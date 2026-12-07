# Kế hoạch Khôi phục, Tách nhóm Supabase & Vận hành MEEHOA TIME

> Trạng thái hiện tại: **CHỜ DUYỆT / CHƯA ĐẠT** (Chưa đụng tới OPS, chưa mở lại hoặc chuyển dự án Supabase cũ, chưa đưa lên `main` / web thật).

---

## 1. Kết quả kiểm tra hiện trạng (Chỉ đọc)

### A. Website đang trỏ về đâu & Lỗi HTTPS trên iPhone
- Trang web hiện tại `http://chamcong.meehoasg.com/` (GitHub Pages từ nhánh `main`, commit `62cd2d5`) đang build bundle `/assets/index-BJaWHG2T.js` trỏ tới:
  - `SUPABASE_URL`: `https://lhgjyujbodxsdnbttkln.supabase.co`
  - `SUPABASE_ANON_KEY`: `sb_publishable_2tHmX3LG0aTMjctRzPx0aw_x78S0dWw`
- DNS Cloudflare cho `meehoasg.com` đang có bản ghi `CNAME chamcong.meehoasg.com -> alext-tech98.github.io` (`proxied: false`).
- **Lỗi nghiêm trọng cần xử lý trước khi dùng iPhone**: GitHub Pages hiện báo `https_enforced: false` và truy cập `https://chamcong.meehoasg.com/` đang lỗi chứng chỉ TLS (`no alternative certificate subject name matches target host name`). iPhone Safari **bắt buộc HTTPS** để cấp quyền `navigator.geolocation` (chấm công GPS).

### B. Hiện trạng Supabase & Tách TIME khỏi OPS
- Tổ chức hiện tại: `meehoasgg` (`wrrijfopxqixxvovsajd`, gói `free` / `tier_free`), chứa 2 dự án tại vùng `ap-northeast-1`:
  1. `zxnfhshnavbmvdthrmrd` (`AlexT-tech98's Project`, `ACTIVE_HEALTHY`, Postgres `17.6.1.166`) — **OPS** (không đụng chạm).
  2. `lhgjyujbodxsdnbttkln` (`MEEHOA CHECK IN`, `INACTIVE` / tạm dừng, Postgres `17.11.0.002`, tạo `2026-09-30`) — **TIME**.
- Edge Functions đã triển khai sẵn trên `lhgjyujbodxsdnbttkln` (ngày `2026-10-02`): `employee-login` (v1), `staff-admin` (v2), `admin-staff` (v2).
- **Hạn mức gói Free**:
  - Supabase Free cho phép tối đa **2 dự án Free đang chạy (active)** trên toàn bộ các tổ chức mà tài khoản làm Owner/Admin. Dự án đang tạm dừng (`INACTIVE`) không tính vào suất active.
  - Hiện đang có 1 dự án active (`OPS`), nên còn **1 suất active Free**.
  - Tuy nhiên, **quota tài nguyên hàng tháng** (5 GB egress, 1 GB Storage, 500.000 Edge Function invocations, 2M Realtime messages, Fair Use Policy) được **tính chung theo từng tổ chức**. Vì vậy tách `MEEHOA CHECK IN` sang một **tổ chức Free riêng** sẽ tách biệt hoàn toàn hạn mức và rủi ro Fair Use của TIME khỏi OPS.
- **Điều kiện chuyển dự án (Project Transfer) & Bản sao lưu**:
  - Tài liệu Supabase yêu cầu: là Owner tổ chức nguồn, tối thiểu Member ở tổ chức đích, không bật GitHub integration connection, không có log drains / project-scoped role, cùng region (`ap-northeast-1` giữ nguyên).
  - **Bản sao lưu**: Ở gói Free, Supabase không cung cấp file backup tải trực tiếp trong khi dự án còn trong **cửa sổ 90 ngày khôi phục 1-click** (từ `2026-09-30` đến `2026-12-07` là ~68 ngày, vẫn còn trong cửa sổ 90 ngày). Để lấy bản sao logic (`pg_dump`), cần chuyển dự án sang nhóm riêng trước rồi mới bật lại (`Restore`) và dump SQL dự phòng.
  - **Giới hạn công cụ MCP**: `supabase_mcp` không có API tạo tổ chức mới (`create_organization`) hoặc gọi `POST /v2/projects/{ref}/transfers/previews`. Chủ tiệm cần tạo nhóm Free trống qua Dashboard (hoặc cấp PAT có quyền org), sau đó kiểm tra preview chuyển dự án `lhgjyujbodxsdnbttkln` sang nhóm mới.
- **Ảnh hưởng tới đăng nhập & URL khi chuyển trực tiếp**:
  - Chuyển dự án giữa 2 tổ chức giữ nguyên `project_ref` (`lhgjyujbodxsdnbttkln`), URL (`https://lhgjyujbodxsdnbttkln.supabase.co`), API keys, bảng dữ liệu, Edge Functions và `auth.users`. Người dùng không phải đổi mật khẩu hay cài lại URL nếu chuyển trực tiếp thành công.
  - Nếu chuyển trực tiếp không thực hiện được: phải bật dự án tạm (hoặc khôi phục sau 90 ngày bằng bản backup tải về), `pg_dump` schema + bảng `public` + lưu ý **`auth.users` password hash và UID** cần export/import tương thích hoặc cấp lại mật khẩu qua `admin-staff`, tạo dự án mới trong nhóm riêng, đối chiếu đủ dữ liệu rồi mới cập nhật GitHub Actions Variables (`SUPABASE_URL`, `SUPABASE_ANON_KEY`).

---

## 2. Phương án vận hành & Quay lại (Rollback)

### Bước triển khai đề xuất (chỉ thực hiện sau khi Chủ tiệm duyệt từng bước)
1. **Duyệt 1 — Tạo nhóm Free riêng & kiểm tra chuyển**: Chủ tiệm tạo nhóm Free trống (vd: `meehoa-time`) và duyệt kiểm tra điều kiện chuyển dự án `lhgjyujbodxsdnbttkln` sang nhóm đó (chưa bật lại trong nhóm `meehoasgg` chung OPS).
2. **Duyệt 2 — Chuyển nhóm & Bật lại TIME + Sao lưu ngay**: Sau khi chuyển sang nhóm riêng, bật lại `lhgjyujbodxsdnbttkln`, thực hiện ngay `pg_dump` (schema + data) lưu ngoài Supabase làm bản sao lưu trước khi áp dụng migration `supabase/migrations/202612070001_recovery_production_readiness.sql` và triển khai `employee-login` + `admin-staff`.
3. **Duyệt 3 — Sửa HTTPS cho `chamcong.meehoasg.com`**: Bật Cloudflare Proxy hoặc verify chứng chỉ GitHub Pages + bật `Enforce HTTPS` để iPhone Safari gọi được GPS.
4. **Duyệt 4 — Gộp nhánh `fix/meehoa-time-recovery` vào `main` & Chạy thử song song**:
   - Đưa bản đã nghiệm thu từ nhánh `fix/meehoa-time-recovery` lên `main` (GitHub Actions tự build & deploy Pages).
   - Chạy thử song song với bảng chấm công hiện tại trọn **1 kỳ lương**, đối chiếu mọi chênh lệch trước khi nghiệm thu chính thức.

### Cách quay lại (Rollback) nếu có sự cố khi chạy thử
- **Quay lại mã nguồn web**: `git revert <merge_commit_on_main>` hoặc re-deploy lại commit `62cd2d5` trên GitHub Pages (~1–2 phút khôi phục giao diện cũ).
- **Quay lại cơ sở dữ liệu**: Phục hồi từ bản `pg_dump` chụp ngay sau bước 2 vào dự án mới hoặc khôi phục schema trước migration. Mọi lượt chấm thô (`attendance_events`) là append-only không bị mất khi đổi frontend.
- **Tạm dừng khẩn cấp**: Có thể Pause dự án TIME trong nhóm riêng bất kỳ lúc nào mà hoàn toàn không ảnh hưởng OPS ở nhóm `meehoasgg`.

---

## 3. Các điểm quy định cần Chủ tiệm chốt (không tự ý đổi)

1. **Hệ số làm thêm giờ (OT) cho nhân viên lương giờ**:
   - Hiện tại migration PR #1 và PR #2 đều nhân **1.5x** cho OT (vd: 25.000đ/h × 1.5 = **37.500đ/h**; 2 giờ OT = **75.000đ**), trong khi `lib/time-engine.ts` (`calculatePayroll`) chỉ nhân `otMultiplier = 1.5` cho lương tháng còn lương giờ cộng vào `payableMinutes` ở mức **1.0x** (2 giờ OT = **50.000đ**). Tiệm áp dụng **1.5x** hay **1.0x** cho nhân viên lương giờ?
2. **Tính lương tháng khi nghỉ / chưa đủ ngày chuẩn**:
   - Hiện tại PR #2 chia theo **phút công thực tế** (`min(1.0, regular_minutes / (26 × 8 × 60)) × lương_tháng`), còn `time-engine.ts` chia theo **số ngày công** (`(lương_tháng / 26) × actualWorkedDays`).
   - Ví dụ lương tháng **7.800.000đ**, làm 13 ca × 4h (= 52h): theo phút ra **1.950.000đ**, theo ngày ra **3.900.000đ**. Tiệm chốt tính theo **số giờ chuẩn** (`208h`) hay **số ngày đi làm** (`26 ngày`)?
3. **Đi trễ / về sớm trong phạm vi ân hạn (`grace_minutes = 5`)**:
   - Hiện tại: đi trễ 4 phút không bị gắn cờ ngoại lệ, nhưng `regular_minutes` vẫn tính từ **giờ chấm thực tế** (`payable_start = greatest(check_in, starts_at)`), tức bị trừ 4 phút (vd: ca 4h còn **236 phút = 98.333đ** thay vì **100.000đ**). Tiệm muốn **trừ đúng phút thực tế** hay **tính tròn đủ ca nếu nằm trong 5 phút ân hạn**?
4. **Áp dụng làm tròn (`rounding_minutes`)**:
   - Hiện `settings.rounding_minutes = 0` (tính từng phút) và `capture_attendance` chưa áp dụng `rounding_minutes` ở DB dù UI Cài đặt có chọn `0 / 5 / 15` phút. Tiệm chốt **tính từng phút (`0`)** hay cần áp dụng làm tròn ở DB?
