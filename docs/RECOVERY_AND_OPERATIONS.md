# MEEHOA TIME — Hướng dẫn Khôi phục, Thử nghiệm iPhone & Bàn giao Triển khai

> **Kết luận trạng thái hiện tại:** **CHƯA SẴN SÀNG DEPLOY**  
> 1. **Kho Supabase sạch (`MEEHOA TIME` / `kuawjxyzmbdnrrzbadob`):** **ĐÃ DỰNG, KHỚP LỊCH SỬ `7/7` & ĐẠT E2E BẰNG TÀI KHOẢN GIẢ** (`202609160001` → `202612070001`, 2 Edge Functions `ACTIVE`, kịch bản `T1–T6` + đối chiếu lương VND + khóa kỳ).  
> 2. **iPhone Safari tại tiệm:** **Đã đạt phần ngoài vùng** (anh đã thử thực tế ngoài vùng `120m` và hệ thống báo **`Ngoài phạm vi`**); **CHƯA ĐẠT phần trong vùng `120m`** (chưa thử check-in → check-out → tải lại trên bản nối kho thật tại tiệm).  
> 3. **Chính sách tiền công chưa chốt (3 mục):** Chủ tiệm đã chốt **lương theo giờ** cho luồng vận hành hiện tại; **3 mục hệ số ngày lễ, hệ số tăng ca (OT), cách trả phần phút lẻ sau duyệt OT** hiện chỉ dùng số thử nghiệm, cần chốt trước khi tính lương thật.  
> 4. **Phạm vi bảo toàn:** **Chưa thay đổi** DNS `meehoasg.com`, cài đặt GitHub Pages `chamcong.meehoasg.com`, nhánh `main` (`62cd2d5`), hay nhóm `meehoasgg` / kho OPS (`zxnfhshnavbmvdthrmrd`).

---

## 1. Phân tách bản thử nối kho sạch vs. bản giả trình duyệt

| Môi trường / URL | Kết nối dữ liệu | Giới hạn truy cập | Mục đích & trạng thái |
|---|---|---|---|
| **Bản thử riêng nối kho sạch (dùng để test tại tiệm):** `https://meehoa-time-staging.meehoasg.workers.dev/` | Nối **trực tiếp** `meehoa-time-clean` (`kuawjxyzmbdnrrzbadob`, **không mock**) | Khóa **Cloudflare Access** (`MEEHOA Owner Only`, OTP qua `workjocelyn7@gmail.com`; truy cập chưa xác thực trả `HTTP/2 302`) | **Dùng bản này để anh thử trong vùng `120m` trên iPhone.** Đã xếp sẵn 4 ca giả cho `NVTEST` (`08/12–11/12`). |
| **Bản xem thử HTTPS mock cũ:** `https://meehoa-time-preview.pages.dev/` | Chế độ mock (`VITE_MOCK_ACCEPTANCE=1`, chỉ lưu trong trình duyệt) | Cloudflare Pages (chỉ dữ liệu giả) | Chỉ dùng test giao diện offline/mock trước đây; **không dùng cho đợt kiểm thử nối kho lần này.** |
| **Kho test nội bộ trên `kuawjxyzmbdnrrzbadob`** | Tổ chức E2E (`QL01`/`NV01`/`NV02`) đã khóa kỳ `2026-12-01..2026-12-31` | RLS chặt theo tổ chức | Giữ nguyên làm bằng chứng đối chiếu `T1–T6`. |
| **Tổ chức thử iPhone trên `kuawjxyzmbdnrrzbadob`** | **`MEEHOA TIME - Thử nghiệm iPhone`** (`QLTEST`, `NVTEST`, kỳ `2026-12` đang mở) | RLS tách biệt hoàn toàn với `QL01` & OPS | Phục vụ test Safari iPhone tại tiệm ghi nhận vào Postgres thật. |

---

## 2. Hướng dẫn ngắn để anh thử tại tiệm trên Safari iPhone

*(Dùng bản nối kho thật **`https://meehoa-time-staging.meehoasg.workers.dev/`**, tuyệt đối không dùng bản giả trình duyệt. Thông tin đăng nhập tài khoản giả `NVTEST` và `QLTEST` được lưu cục bộ trong tệp tạm ở máy, không đưa lên git/báo cáo).*

### Các ca thử đã xếp sẵn cho `NVTEST` (giờ Việt Nam UTC+7, địa điểm `10.7932193, 106.7037517`, bán kính `120m`)
- `2026-12-08 22:00 → 2026-12-09 01:00` (*Ca thử iPhone tối 08/12*)
- `2026-12-09 08:00 → 2026-12-09 18:00` (*Ca thử iPhone 09/12*)
- `2026-12-10 10:00 → 2026-12-10 18:00` (*Ca thử iPhone 10/12*)
- `2026-12-11 10:00 → 2026-12-11 18:00` (*Ca thử iPhone 11/12*)

### Kịch bản 5 bước tại tiệm
1. **Mở khóa & đăng nhập:** Mở `https://meehoa-time-staging.meehoasg.workers.dev/` bằng **Safari trên iPhone** → nhập email OTP (`workjocelyn7@gmail.com`) để qua lớp Cloudflare Access → đăng nhập bằng tài khoản giả **`NVTEST`**.
2. **Xác nhận hiện đúng ca trên kho:** Vào tab **`Chấm công GPS`**, kiểm tra footer hiện **`Supabase Cloud (Singapore)`** và thẻ ca hiện đúng ca được xếp (ví dụ `22:00 — 01:00 (+1 ngày)` hoặc `08:00 — 18:00`, không cố định `10:00–18:00`).
3. **Thử trong vùng `120m` — Chấm vào:** Đứng trong tiệm (bật *Vị trí chính xác* cho Safari) → bấm **`Bấm Check-in bằng GPS`** → đợi máy chủ xác nhận hiển thị giờ check-in.
4. **Thử trong vùng `120m` — Chấm ra & tải lại trang:** Bấm **Check-out** → **tải lại trang Safari (`Reload`)** → kiểm tra giờ check-in/check-out và trạng thái ca/giờ công **vẫn còn nguyên**.
5. **Báo lại cho agent đối chiếu kho:** Nhắn lại sau khi thử xong để agent truy vấn bảng `attendance_events` trên `kuawjxyzmbdnrrzbadob` xác nhận mỗi lượt `check_in` / `check_out` **chỉ lưu đúng 1 dòng**, không trùng.

---

## 3. Lỗi đóng gói thực tế đã phát hiện & xử lý ở `lib/supabase.ts`

Trong lúc dựng và chạy thử bản static nối kho thật (`npm run build:static`), phát hiện **`lib/supabase.ts` trước đây kiểm tra `'env' in import.meta`**, khiến trình duyệt khi tải ES module trả kết quả `false` và báo lỗi **`"Supabase chưa được cấu hình"`** dù lúc build đã truyền `VITE_SUPABASE_URL` và `VITE_SUPABASE_ANON_KEY`.
- **Đã sửa:** cập nhật `lib/supabase.ts` đọc trực tiếp `import.meta.env?.VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_SUPABASE_PUBLISHABLE_KEY` (Vite inline tĩnh trực tiếp vào bundle sản xuất).
- **Đã kiểm chứng lại:** sau khi build lại và deploy phiên bản mới (`9c14b055`), xác minh bundle không còn chuỗi `'env' in import.meta` và không chứa `mock-acceptance-store`; đăng nhập `NVTEST` trên bundle này gọi `employee-login` tới `kuawjxyzmbdnrrzbadob` thành công (`HTTP 200`) và tải đúng 4 ca xếp sẵn.

---

## 4. Đối chiếu cấu trúc, lịch sử cài đặt `7/7` & lưu trữ mã nguồn

- **Lưu trữ bản mã đã kiểm thử:** Toàn bộ mã nguồn, 7 file SQL migration và báo cáo nghiệm thu được lưu công khai/kiểm soát phiên bản trên nhánh **`fix/meehoa-time-recovery`** của repo `https://github.com/AlexT-tech98/meehoa-time` (chưa merge vào `main`).
- **Đối chiếu lịch sử cài đặt để lần sau KHÔNG chạy lại 7 bước đã cài:**
  - Bảng `supabase_migrations.schema_migrations` trên `kuawjxyzmbdnrrzbadob` đã được căn khớp **1:1** với tiền tố 7 file trong `supabase/migrations/`:
    1. `202609160001` — `202609160001_initial_schema`
    2. `202609160002` — `202609160002_functions`
    3. `202609160003` — `202609160003_v1_complete_schema`
    4. `202610020001` — `202610020001_production_readiness`
    5. `202610020002` — `202610020002_staff_compensation_history`
    6. `202610020003` — `202610020003_exception_payable_review`
    7. `202612070001` — `202612070001_recovery_production_readiness`
  - **Cấu trúc đã đối chiếu:** `16/16` bảng `public` đã bật RLS (`relrowsecurity = true`), view `public.payroll_fund_realtime` bật `{security_invoker=true}`, `5` trigger bảo vệ bất biến (`shifts` và `payroll_*`), `1` hàm `public.capture_attendance` duy nhất (9 tham số), `9` hàm nội bộ trong schema `private`, và 2 Edge Functions `ACTIVE` (`employee-login` `verify_jwt: false`, `admin-staff` `verify_jwt: true`).
  - Nhờ khớp `version` 1:1, lần triển khai sau bằng `supabase db push` (hoặc tạo migration mới `> 202612070001` khi chốt 3 hệ số lương) sẽ nhận diện đủ `7/7` và **chỉ chạy phần bổ sung mới**, không chạy lại 7 bước đã cài.

---

## 5. Chính sách đã chốt vs. 3 mục CHƯA tự đặt

| Chính sách | Trạng thái | Giá trị thử nghiệm đang dùng trên kho test | Cần anh chốt trước khi tính lương thật |
|---|---|---|---|
| **Tính lương theo giờ cho luồng hiện tại** | **ĐÃ CHỐT** | `(phút_hợp_lệ / 60) × đơn_giá_giờ` | Không còn là điểm nghẽn cho đợt triển khai này |
| **1. Hệ số ngày lễ** | **CHƯA CHỐT** | Tách riêng `holiday_minutes`, tạm để `holiday_amount = 0`, `holiday_multiplier = null` | Anh chốt hệ số ngày lễ |
| **2. Hệ số tăng ca (OT)** | **CHƯA CHỐT** | Tạm dùng **`1.5×`** làm số thử | Anh chốt hệ số tăng ca |
| **3. Cách trả phần phút lẻ sau duyệt OT** | **CHƯA CHỐT** | Tạm tính theo **số phút chính xác** sau duyệt | Anh chốt trả từng phút chính xác hay làm tròn block (`15p`/`30p`) |

---

## 6. Phương án sửa HTTPS riêng cho web thật `chamcong.meehoasg.com` & Rollback (chỉ thực hiện khi duyệt triển khai)

- **Hiện trạng đã xác minh (không đụng lúc này):** DNS `CNAME chamcong.meehoasg.com` → `alext-tech98.github.io.` (`proxied: false`), GitHub Pages đang `https_enforced: false`.
- **Cách sửa cô lập khi được duyệt:** giữ nguyên `CNAME` DNS-only trên Cloudflare (không đụng OPS) → Remove rồi nhập lại `chamcong.meehoasg.com` trong GitHub Pages Custom domain → kiểm tra TLS HTTP `200` → bật **Enforce HTTPS**, trỏ GitHub Variables sang kho sạch đã chốt chính sách, bật `Leaked Password Protection` trên Auth, rồi mới merge `fix/meehoa-time-recovery` vào `main`.
- **Rollback nhanh (< 2 phút):** `git revert -m 1 <merge_commit_sha>` trên `main` cho giao diện web; giữ nguyên dữ liệu gốc append-only trong `attendance_events`.
