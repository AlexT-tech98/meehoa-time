# Báo cáo Kiểm thử & Nghiệm thu Dữ liệu giả (MEEHOA TIME)

- **Nhánh sửa lỗi**: `fix/meehoa-time-recovery` (tách từ `origin/fix/production-readiness-v2`)
- **Kết luận nghiệm thu tổng thể**: **CHƯA ĐẠT / CHỜ DUYỆT**
  - Dữ liệu giả & giao diện cục bộ (`http://127.0.0.1:4173/`): **ĐẠT** theo phạm vi mô phỏng.
  - Nghiệm thu thực tế trên **iPhone thật**, **Supabase thật trong nhóm riêng**, và **1 kỳ đối chiếu song song tại tiệm**: **CHƯA THỰC HIỆN** (chờ duyệt tách nhóm & sửa HTTPS).

---

## 1. Tổng hợp kiểm tra tự động sau chỉnh sửa

| Hạng mục | Lệnh kiểm tra | Kết quả |
| :--- | :--- | :--- |
| Unit + Acceptance Tests | `npm test` | **37/37 PASS** (`tests/time-engine.test.ts`: 23, `tests/data-service.test.ts`: 6, `tests/acceptance-scenarios.test.ts`: 8) |
| Lint | `npm run lint` (`oxlint app lib tests`) | **0 errors, 0 warnings** (11 files) |
| TypeScript | `npx tsc --noEmit` | **0 errors** |
| Static Build & Bundle Hygiene | `npm run build:static` | **PASS** — `dist_static/assets/index-*.js` không chứa mã mock test (`NO_MOCK_STORE_IN_PROD_BUNDLE`) |

---

## 2. Kết quả từng kịch bản nghiệm thu dữ liệu giả (`tests/acceptance-scenarios.test.ts`)

Cấu hình dữ liệu giả: 1 quản lý (`QL01`), 2 nhân viên (`NV01` Nguyễn Thị Linh — `25.000đ/h`; `NV02` Trần Gia Huy — `7.800.000đ/tháng`, chuẩn `26 ngày × 8h = 208h`), vị trí shop `(10.7932193, 106.7037517)`, bán kính `120m`, độ chính xác GPS tối đa `150m`, ân hạn `5 phút`.

| Kịch bản | Mô tả bước thử | Kết quả thực tế & Bằng chứng | Trạng thái |
| :--- | :--- | :--- | :--- |
| **TC01** | Ca qua nửa đêm `22:00 → 02:00` (`NV01`): check-in `22:00`, đóng/mở lại app lúc `01:30` ngày hôm sau, check-out `02:00` | Lúc `01:30`, `fetchAttendanceShift` trả đúng ca `in_progress`, `fetchAttendanceForShift` phục hồi trạng thái đã check-in; sau check-out ghi `regular_minutes = 240` (4h), `overtime_minutes = 0`, `pending_minutes = 0` | **PASS** |
| **TC02** | Quên check-out (`NV01` ca `08:00–12:00`): `refreshPayrollPeriod` giữ công, `NV01` gửi giải trình, `QL01` duyệt | Trước duyệt: `pending_minutes = 240`, `confidence = 'pending'`, khóa lương bị chặn (`PAYROLL_HAS_PENDING_ITEMS`). Sau duyệt giải trình: `regular_minutes = 240`, `gross_amount = 100.000đ`, mảng `attendance_events` gốc (`08:00`) giữ nguyên bất biến | **PASS** |
| **TC03** | Tăng ca (OT): `NV01` check-out trễ +120p (ca 1) và +60p (ca 2); `QL01` duyệt 90p ca 1, từ chối ca 2 | Trước duyệt: OT nằm ở `pending_minutes = 180` (`gross_amount = 200.000đ`). Sau duyệt 90p + từ chối 60p: `overtime_minutes = 90`, `overtime_amount = 56.250đ` (`1.5h × 25.000 × 1.5`), `gross_amount = 256.250đ`, `pending_minutes = 0` | **PASS** |
| **TC04** | GPS ngoài vùng (~450m > `120m`) và GPS kém chính xác (`±200m > 150m`) | Bị từ chối ngay với `OUTSIDE_GEOFENCE` và `GPS_ACCURACY_TOO_LOW`; `0` bản ghi `attendance_events` được tạo | **PASS** |
| **TC05** | Mất mạng trước và sau khi máy chủ ghi nhận, bấm lại sau >30s | Rớt trước khi tới server -> báo `NETWORK_ERROR`, `0` bản ghi. Rớt khi nhận phản hồi -> client giữ nguyên `idempotency_key` gửi lại -> server trả về đúng bản ghi gốc, tổng số punch của ca = **2** (1 vào, 1 ra, không trùng) | **PASS** |
| **TC06** | Đối chiếu bảng tính tay lương giờ & lương tháng | `NV01` (16h thường + 2h OT duyệt + 1h OT chờ): tính tay `16×25.000 + 2×25.000×1.5 = 475.000đ` (chờ `25.000đ`), hệ thống khớp `475.000đ` (`overtime_amount = 75.000đ`, `pending_amount = 25.000đ`). `NV02` (104h = 50% chuẩn 208h + 2h OT duyệt, đơn giá `37.500đ/h`): tính tay `3.900.000 + 2×37.500×1.5 = 4.012.500đ`, hệ thống khớp `4.012.500đ` | **PASS** |
| **TC07** | Quyền riêng tư nhân viên | Đăng nhập `NV01`: `fetchStaffProfiles`, `fetchPayrollLines`, `fetchShiftsForRange` chỉ trả đúng bản ghi của `NV01`; gọi RPC quản lý bị từ chối `PERMISSION_DENIED_NOT_MANAGER` | **PASS** |
| **TC08** | Khóa kỳ lương, tăng lương sau khóa & mở lại | Khóa kỳ chốt `is_locked = true`, `snapshot_rate = 25.000`, `gross_amount = 200.000đ`. Đổi lương `NV01` thành `35.000đ/h` và gọi `refreshPayrollPeriod` -> kỳ đã khóa vẫn giữ nguyên `25.000đ/h` và `200.000đ`; chấm công vào ca thuộc kỳ đã khóa bị chặn (`PAYROLL_PERIOD_LOCKED`) | **PASS** |

---

## 3. Kiểm thử giao diện tương tác trên trình duyệt cục bộ (`http://127.0.0.1:4173/`)

Chạy với `VITE_MOCK_ACCEPTANCE=1`, **0 lỗi console / page error** sau khi vá lỗi `process is not defined` tại `lib/supabase.ts`:

- **Khung nhìn iPhone (`390×844`, tài khoản `NV01`)**:
  - Màn hình đăng nhập hiển thị đúng mã NV; banner trạng thái `Thử nghiệm dữ liệu giả (Mock)`.
  - Tab Chấm công hiển thị đúng ca qua đêm `22:00 — 02:00 (+1 ngày)` (không còn `10:00 — 18:00`).
  - Nút Check-in khi trình duyệt headless không có GPS trả thông báo lỗi rõ ràng (`Hết thời gian chờ lấy GPS...`), không báo thành công giả.
  - Mục `Ngoại lệ & Giải trình của tôi` hiển thị `Quên Check-out`, gửi giải trình thành công (`Đã gửi giải trình`), giữ nguyên punch gốc.
  - Tab `Bảng lương` của `NV01` chỉ hiển thị `Nguyễn Thị Linh` (`25.000đ/h`), ẩn hoàn toàn `NV02` và `QL01`.
- **Khung nhìn Quản lý (`1280×800`, tài khoản `QL01`)**:
  - Tab `Duyệt đơn` hiển thị đơn giải trình của `NV01`, bấm `Duyệt & Cộng Payable` thành công.
  - Tab `Bảng lương` hiển thị đủ 3 nhân sự với mức lương riêng (`25.000đ/h`, `7.800.000đ`, `15.000.000đ`), tách rõ `Giờ thường: 4h (100.000đ)` và `OT đã duyệt: 0h (0đ)`.
  - Bấm `Khóa & Chốt bảng lương kỳ hiện tại` -> trạng thái chuyển `Đã khóa (Locked)` + thẻ `Đã khóa snapshot`; tải lại trang (`reload`) và mở lại `Bảng lương` -> trạng thái khóa vẫn giữ nguyên.
- **Lưu ý đã vá ngay sau lượt test trình duyệt**: đã bổ sung thẻ `Chờ duyệt` luôn hiển thị rõ trên từng dòng lương và chỉnh toast thông báo tự xuống dòng trên màn hình 390px.
- **Ảnh chụp minh chứng cục bộ**: `/Users/heymac/.gemini/antigravity/brain/70ae8acf-bfa9-403d-a94e-5a924ba59c2f/browser_evidence/bbd69848-bfff-46fe-b153-c8140998b275/final_step_44.png`
