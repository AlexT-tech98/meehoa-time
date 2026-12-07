# MEEHOA TIME — Hướng dẫn Khôi phục, Vận hành & Bàn giao Triển khai

> **Trạng thái hiện tại:** **CHƯA ĐẠT / CÒN CHẶN** để báo *"sẵn sàng deploy"* vì **chưa dựng và kiểm chứng được kho Supabase đích sạch** bên trong nhóm `MEEHOA TIME` (phiên làm việc này chỉ có quyền MCP trên nhóm `meehoasgg`, và nhóm `MEEHOA TIME` hiện hết suất Free do dự án cũ `lhgjyujbodxsdnbttkln` đang bật). Toàn bộ mã nguồn, SQL và kiểm chứng máy cục bộ đã sẵn sàng trên nhánh `fix/meehoa-time-recovery` (không tự merge/push `main`, không đụng OPS).

---

## 1. Nhận diện phiên bản bàn giao & cô lập OPS

- **Repository:** `https://github.com/AlexT-tech98/meehoa-time`
- **Nhánh bàn giao:** `fix/meehoa-time-recovery` (tách biệt hoàn toàn khỏi `main` đang ở `62cd2d5`; chạy `git rev-parse --short HEAD` sau commit cuối để lấy SHA bàn giao chính xác).
- **Dự án OPS cần cô lập tuyệt đối (KHÔNG ĐỤNG):**
  - Supabase Org: `meehoasgg` (`wrrijfopxqixxvovsajd`)
  - Project: `zxnfhshnavbmvdthrmrd` (`ACTIVE_HEALTHY`, Postgres `17.6.1.166`, `ap-northeast-1`)
- **Dự án TIME cũ (chưa đụng, không phục hồi dữ liệu cũ):**
  - Project ref: `lhgjyujbodxsdnbttkln` (`MEEHOA CHECK IN`) thuộc nhóm `MEEHOA TIME`, đang phản hồi HTTP `401` tại `/rest/v1/` và `/auth/v1/health` (đang bật và chiếm suất Free `2/2`).
  - Lỗi chặn hiện tại trong phiên Agent: `supabase_mcp` OAuth chưa được cấp quyền cho org `MEEHOA TIME` (`get_project("lhgjyujbodxsdnbttkln")` trả `MCP error -32600: You do not have permission to perform this action`).

---

## 2. Hướng dẫn dựng kho Supabase sạch & nối dự án mới (`MEEHOA TIME`)

### Bước 2.1 — Giải phóng 1 suất Free trong nhóm `MEEHOA TIME` (chủ tiệm duyệt & thực hiện / cấp quyền)
1. Vào Supabase Dashboard → chuyển sang organization **`MEEHOA TIME`**.
2. Kiểm tra lại dự án cũ **`lhgjyujbodxsdnbttkln` (`MEEHOA CHECK IN`)** để xác nhận không phục vụ nghiệp vụ thật hiện tại ở tiệm.
3. Bấm **Pause project** đúng dự án **`lhgjyujbodxsdnbttkln`** (KHÔNG xóa vĩnh viễn, KHÔNG nâng gói, KHÔNG đụng nhóm `meehoasgg` / OPS `zxnfhshnavbmvdthrmrd`).

### Bước 2.2 — Tạo dự án Free sạch trong nhóm `MEEHOA TIME`
1. Trong organization **`MEEHOA TIME`**, tạo mới 1 Free project (ví dụ: `meehoa-time-clean`, region khuyến nghị Singapore `ap-southeast-1` hoặc Tokyo `ap-northeast-1`).
2. Lưu lại:
   - `<NEW_PROJECT_REF>`
   - `SUPABASE_URL`: `https://<NEW_PROJECT_REF>.supabase.co`
   - `SUPABASE_ANON_KEY` (hoặc Publishable key mới `sb_publishable_...`)
   - `SUPABASE_SERVICE_ROLE_KEY` (tuyệt đối KHÔNG đưa vào frontend hoặc git)

### Bước 2.3 — Nạp cấu trúc CSDL sạch (đã kiểm chứng trên Postgres 17 PGlite)
Có 2 cách tương đương nhau (cả hai đã vượt qua 10/10 nhóm kiểm tra trên Postgres 17):
- **Cách A (Supabase SQL Editor trên Dashboard):**
  1. Chạy toàn bộ file `supabase/00_FULL_SETUP_MEEHOA_V1.sql`.
  2. Chạy tiếp file `supabase/migrations/202612070001_recovery_production_readiness.sql` (file này tự gỡ overload 6 tham số cũ `public.capture_attendance`, bổ sung schema `private`, RLS cô lập nhân viên, khóa kỳ, tách công thường/OT/chờ duyệt và siết quyền `bootstrap_organization` chỉ cho `service_role`).
- **Cách B (Supabase CLI):**
  ```bash
  supabase link --project-ref <NEW_PROJECT_REF>
  supabase db push
  ```
  *(Toàn bộ 7 file trong `supabase/migrations/` đã được sửa lỗi thiếu `bootstrap_organization` ở `202610020001_production_readiness.sql` để chạy tuần tự sạch từ đầu).*

### Bước 2.4 — Tạo tài khoản Quản lý (`QL01`) & Bootstrap cửa hàng
1. Vào **Authentication → Users** trên dự án mới → tạo user đầu tiên cho Quản lý/Chủ tiệm (ví dụ email nội bộ `ql01@time.meehoa.local` hoặc email thật của anh) → sao chép `<OWNER_UUID>`.
2. Trong **SQL Editor** (chạy dưới quyền quản trị `postgres` / `service_role` vì API `anon`/`authenticated` đã bị chặn gọi `bootstrap_organization`):
   ```sql
   select public.bootstrap_organization(
     '<OWNER_UUID>'::uuid,
     'MEEHOA TIME',
     'Meehoasg - Tiệm Hoa Tươi Bình Thạnh',
     10.7932193,
     106.7037517,
     120
   );

   update public.profiles
   set email = 'ql01@time.meehoa.local'
   where id = '<OWNER_UUID>'::uuid;
   ```
   *(Thay `'ql01@time.meehoa.local'` đúng bằng email của `<OWNER_UUID>` vừa tạo để đăng nhập bằng mã `QL01`).*

### Bước 2.5 — Deploy 2 Edge Functions
- `employee-login` **BẮT BUỘC** tắt `verify_jwt` (`--no-verify-jwt`) vì nhân viên gọi hàm này trước khi có JWT đăng nhập:
  ```bash
  supabase functions deploy employee-login --project-ref <NEW_PROJECT_REF> --no-verify-jwt
  ```
- `admin-staff` giữ nguyên bật xác thực JWT (`verify_jwt = true`), tự kiểm tra role `owner`/`admin` phía server:
  ```bash
  supabase functions deploy admin-staff --project-ref <NEW_PROJECT_REF>
  ```

### Bước 2.6 — Nối frontend với kho mới
- Trong GitHub repo `AlexT-tech98/meehoa-time` → **Settings → Secrets and variables → Actions → Variables**:
  - `SUPABASE_URL` = `https://<NEW_PROJECT_REF>.supabase.co`
  - `SUPABASE_ANON_KEY` = `<NEW_ANON_OR_PUBLISHABLE_KEY>`
- Workflow `.github/workflows/deploy.yml` sẽ chạy `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run build:static` với `VITE_SUPABASE_URL` và `VITE_SUPABASE_ANON_KEY` (không chứa `VITE_MOCK_ACCEPTANCE` và không đóng gói dữ liệu mock vào `dist_static`).

---

## 3. Cách sửa HTTPS riêng cho `chamcong.meehoasg.com` (cô lập, không đụng OPS)

**Hiện trạng đã kiểm tra:**
- `dig +short CNAME chamcong.meehoasg.com` → `alext-tech98.github.io.`
- `dig +short AAAA chamcong.meehoasg.com` → `2606:50c0:8000..8003::153` (IP GitHub Pages)
- `dig +short CAA meehoasg.com` → rỗng (không bị CAA chặn phát hành chứng chỉ)
- Cloudflare zone `meehoasg.com` (`c7799bae9d001e05d4bf69f360360403`): bản ghi `chamcong.meehoasg.com` đang đặt `proxied: false` (DNS-only, tạo `2026-11-28`)
- GitHub Pages của repo `meehoa-time`: `https_enforced: false`; truy cập `https://chamcong.meehoasg.com/` đang báo lỗi chứng chỉ (`no alternative certificate subject name matches target host name`).

**Các bước xử lý an toàn chỉ riêng `chamcong.meehoasg.com`:**
1. Trên Cloudflare Dashboard (`meehoasg.com`), **KHÔNG ĐỤNG** bản ghi nào của OPS; chỉ kiểm tra đúng bản ghi `chamcong` phải giữ nguyên `CNAME → alext-tech98.github.io.` và tắt đám mây cam (**DNS only / `proxied: false`**) để GitHub Pages xác thực Let's Encrypt HTTP-01 sạch sẽ.
2. Vào GitHub repo `AlexT-tech98/meehoa-time` → **Settings → Pages → Custom domain**:
   - Bấm **Remove** xóa `chamcong.meehoasg.com` → Save → chờ khoảng 1–2 phút.
   - Nhập lại `chamcong.meehoasg.com` → Save để GitHub tạo lại yêu cầu kiểm tra DNS & cấp chứng chỉ Let's Encrypt.
3. Chờ thông báo **DNS check successful** và chứng chỉ được cấp xong (thường 5–15 phút). Kiểm tra từ terminal:
   ```bash
   curl -Iv https://chamcong.meehoasg.com/
   ```
   Xác nhận không còn lỗi SAN/SSL và trả HTTP `200`.
4. Sau khi chứng chỉ hợp lệ mới tick **Enforce HTTPS** trong GitHub Pages Settings (đây là điều kiện bắt buộc để iPhone Safari cho phép `navigator.geolocation`).

---

## 4. Thứ tự triển khai chuẩn & Cách quay lại nếu lỗi

### Thứ tự triển khai (sau khi chủ tiệm duyệt)
1. Chủ tiệm chốt **4 quy tắc tính công/lương** ở Mục 6; nếu khác mặc định hiện tại (`1.5×`, chia theo phút, giữ nguyên giờ thực tế trong 5p ân hạn, làm tròn `0` phút), cập nhật SQL/UI + chạy lại toàn bộ test trước khi triển khai.
2. Thực hiện Mục 2 (`Pause lhgjyujbodxsdnbttkln` → tạo project sạch trong `MEEHOA TIME` → chạy SQL → `bootstrap_organization` → deploy Edge Functions → tạo `QL01` + tài khoản thử `NV01`/`NV02` → kiểm tra trực tiếp RPC & RLS trên kho mới).
3. Cập nhật GitHub Actions Variables (`SUPABASE_URL`, `SUPABASE_ANON_KEY`) cho kho sạch.
4. Sửa chứng chỉ HTTPS riêng cho `chamcong.meehoasg.com` (Mục 3) — hoặc làm song song trước bước 5.
5. Merge nhánh `fix/meehoa-time-recovery` vào `main` và push để GitHub Actions tự build & deploy lên GitHub Pages.
6. Thực hiện nghiệm thu trên iPhone thật tại tiệm & chạy song song 1 kỳ lương (Mục 5).

### Cách quay lại nếu có lỗi (Rollback)
- **Rollback giao diện web (< 2 phút):**
  - Chạy `git revert -m 1 <merge_commit_sha>` trên `main` và push để GitHub Actions deploy lại bản trước đó (hoặc re-run workflow deploy gần nhất trước khi có lỗi).
- **Rollback / xử lý sự cố CSDL:**
  - Không tự `RESET` hay xóa dữ liệu đã chấm. Nếu lỗi xảy ra **trước khi khóa kỳ**, giữ nguyên bảng `attendance_events` (append-only) và đẩy migration forward-fix hoặc khôi phục từ backup/snapshot của project sạch trước lúc lỗi.
  - Trong suốt kỳ chạy song song 1 tháng, nếu MEEHOA TIME có bất kỳ sự cố nghiêm trọng nào, tiệm vẫn dùng bảng chấm công hiện tại làm nguồn dự phòng đối chiếu cho tới khi vá xong và đối soát khớp 100%.

---

## 5. Kế hoạch thử trên iPhone tại tiệm & chạy song song 1 kỳ lương

### Danh sách kịch bản kiểm thử tại tiệm (1 Quản lý `QL01`, 2 Nhân viên thử `NV01` lương giờ & `NV02` lương tháng)
1. Mở `https://chamcong.meehoasg.com/` trên iPhone Safari: kiểm tra ổ khóa HTTPS hợp lệ, đăng nhập bằng `employeeCode` + mật khẩu.
2. Kiểm tra `Ca làm việc hiện tại` hiển thị đúng ca đã xếp cho nhân viên (không phải `10:00–18:00` cố định).
3. Bật **Vị trí chính xác** trên iOS cho Safari: đứng trong tiệm (`<= 120m`) bấm Check-in → xác nhận chỉ hiện thành công sau khi server trả về + đúng giờ; reload Safari vẫn giữ trạng thái & giờ vào.
4. Đi ra ngoài bán kính (`> 120m`) hoặc test lúc GPS sai số > `150m` → xác nhận hệ thống từ chối kèm thông báo lỗi rõ ràng, không tạo lượt chấm ảo.
5. Bật **Chế độ máy bay** trước khi bấm Check-out → xác nhận app báo rõ `"Mất kết nối mạng — lượt chấm CHƯA được máy chủ xác nhận..."`; tắt chế độ máy bay rồi bấm lại → xác nhận **chỉ có 1 lượt Check-out** và banner hiển thị `Đã hoàn tất ca · Vào HH:mm — Ra HH:mm`.
6. Xếp **ca qua nửa đêm** (`22:00 — 02:00 (+1 ngày)`): chấm vào trước 0h và chấm ra sau 0h trên cùng 1 ca, kiểm tra tổng hợp đúng kỳ/ngày giờ Việt Nam (`Asia/Ho_Chi_Minh`).
7. Giả lập **quên chấm công**: chạy `Làm mới bảng công` → hệ thống giữ số phút vào `Chờ duyệt` (`pending`) → nhân viên gửi `Giải trình` → quản lý duyệt/từ chối → kiểm tra `attendance_events` gốc **vẫn giữ nguyên không bị sửa/bịa giờ**.
8. Kiểm tra **OT**: tan ca muộn hơn > 5 phút → kiểm tra tách riêng `Giờ thường`, `OT đã duyệt`, `Chờ duyệt`; test cả **Duyệt OT** và **Từ chối OT**.
9. Kiểm tra **quyền xem lương & khóa kỳ**: `NV01` chỉ xem được công và lương của `NV01`; quản lý khóa kỳ (`Khóa kỳ lương`) → mở lại kiểm tra snapshot không đổi và không thể chấm/sửa ca trong kỳ đã khóa.

### Chạy song song 1 kỳ lương trước khi dùng chính thức
- Vận hành MEEHOA TIME song song với bảng chấm công hiện tại tại tiệm trong **trọn 1 kỳ lương** (ví dụ từ ngày 01 đến hết tháng).
- Đối chiếu định kỳ (hằng tuần + cuối kỳ) theo từng nhân sự: tổng giờ thường, tổng giờ tăng ca được duyệt, các ca có giải trình/ngoại lệ, số tiền VNĐ phải trả.
- Chỉ công bố **DONE / dùng chính thức** sau khi xử lý sạch mọi chênh lệch và được chủ tiệm nghiệm thu.

---

## 6. Bảng 4 quy tắc còn mâu thuẫn cần chủ tiệm chốt (không tự quyết định)

| STT | Quy tắc cần chốt | Hành vi SQL mới (`202612070001`) | Hành vi trong `lib/time-engine.ts` / luồng cũ | Ví dụ số tiền minh họa (VND) | Quyết định cần anh chọn |
|---|---|---|---|---|---|
| 1 | **Hệ số tăng ca (OT) nhân viên lương giờ** | Nhân **1.5×** đơn giá giờ (`hourly_rate × 1.5`) | Nhân **1.0×** đơn giá giờ (`hourly_rate × 1.0`) | `NV01` (**25.000đ/h**) làm **2 giờ OT đã duyệt**: theo **1.5×** = **75.000đ**; theo **1.0×** = **50.000đ** (chênh **25.000đ**) | Chọn **1.5×**, **1.0×**, hay phân biệt ngày thường / lễ? |
| 2 | **Lương tháng: chia theo giờ hay theo ngày công** | Tính tỷ lệ **phút thường / `(26 × 8 × 60)`** (chặn tối đa `1.0`) | Tính tỷ lệ **số ngày có công / `26`** (`daysWorked / 26`) | `NV02` (**7.800.000đ/tháng**) làm **13 ngày × 4h/ngày = 52h**: theo **giờ (`52 / 208`)** = **1.950.000đ**; theo **ngày (`13 / 26`)** = **3.900.000đ** (chênh **1.950.000đ**) | Chốt chia theo **giờ công thực tế** hay theo **ngày công**? |
| 3 | **5 phút ân hạn (`grace_minutes = 5`) có trừ lương không** | Miễn gắn cờ ngoại lệ (`late`/`early_leave`), nhưng **vẫn tính phút công thực tế** từ lúc chấm (`max(check_in, starts_at)`) | Nếu coi ân hạn là miễn phạt toàn phần thì phải tính đủ từ `starts_at` / đến `ends_at` | `NV01` (**25.000đ/h**), ca 4h (`08:00–12:00` = `100.000đ`), chấm vào `08:04` (trễ **4 phút** ≤ 5p): tính theo **236p** = **98.333đ**; nếu **không trừ** trong ân hạn (240p) = **100.000đ** (chênh **1.667đ/ca**) | Trong 5 phút ân hạn: **vẫn trừ theo phút thực tế** hay **tính đủ giờ ca**? |
| 4 | **Làm tròn phút công (`rounding_minutes`)** | DB mặc định `0` (tính chính xác từng phút); `capture_attendance` chưa áp dụng block làm tròn nếu cài đặt đổi sang `5` hoặc `15` | `lib/time-engine.ts` có tham số `roundingMinutes` | Làm thực tế **3h 52p (232 phút)** ở mức **25.000đ/h**: giữ nguyên **`0` phút (`232p`)** = **96.667đ**; làm tròn block **`15` phút (`225p`)** = **93.750đ** (chênh **2.917đ/ca**) | Giữ **tính đúng từng phút (`0`)** hay làm tròn xuống/gần nhất theo block `5`/`15` phút? |
