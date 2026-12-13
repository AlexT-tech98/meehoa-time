'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Ban,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  Copy,
  FileSpreadsheet,
  LayoutDashboard,
  Link2,
  Lock,
  LocateFixed,
  LogOut,
  Mail,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Settings2,
  ShieldCheck,
  Sparkles,
  UserCircle2,
  Users,
  UserX,
  X,
} from 'lucide-react';
import { hasSupabase, supabase } from '@/lib/supabase';
import { Switch } from '@/components/ui/switch';
import {
  distanceMeters,
  formatExtraAfterShiftWarning,
  formatMultiplierVi,
  splitShiftByVnDate,
} from '@/lib/time-engine';
import {
  detectInAppBrowser,
  extractAndStripActivationToken,
  extractAndStripOAuthCallbackParams,
  InAppBrowserInfo,
  setPendingActivationToken,
} from '@/lib/google-oauth';
import {
  getSession,
  signIn,
  signInMockDemo,
  signInManagerWithAccess,
  signInMockGoogleAccount,
  signOut,
  startGoogleOAuthFlow,
  completeGoogleOAuthCallback,
  fetchGoogleAuthConfig,
  listMockGoogleTestAccounts,
  validateMockActivationTokenStatus,
  claimMockActivationWithGoogle,
  fetchGoogleLinkAdminState,
  createStaffActivationLink,
  cancelStaffActivationLink,
  approveGoogleLinkRequest,
  rejectGoogleLinkRequest,
  unlinkStaffGoogleIdentity,
  revokeStaffAccess,
  fetchProfile,
  fetchStaffProfiles,
  updateStaffProfile,
  fetchShopLocation,
  updateShopLocation,
  fetchShopSettings,
  updateShopSettings,
  fetchAttendanceDashboard,
  recordAttendance,
  fetchShiftsForRange,
  saveWeeklyShifts,
  fetchMyExceptions,
  submitExplanation,
  submitOvertimeRequest,
  fetchPendingApprovals,
  reviewApproval,
  fetchSwappableShifts,
  fetchMyShiftSwaps,
  requestShiftSwap,
  respondShiftSwap,
  cancelShiftSwap,
  fetchCurrentPayrollPeriod,
  fetchPayrollLines,
  refreshPayrollPeriod,
  lockPayroll,
  fetchWageHistories,
  fetchDayMultipliers,
  fetchDayMultiplierHistories,
  upsertDayMultipliers,
  removeDayMultiplier,
  isEmployeePortalMode,
  isMockAcceptanceEnabled,
  provisionStaff,
  bulkProvisionStaff,
  ActivationLinkIssueResult,
  ApprovalItemData,
  DbAttendanceDashboard,
  DbAttendanceDashboardShift,
  DbDayMultiplier,
  DbDayMultiplierHistory,
  DbPayrollLine,
  DbPayrollPeriod,
  DbProfile,
  EmployeeExceptionItem,
  GoogleLinkAdminState,
  MockGoogleTestAccount,
  ReviewApprovalOptions,
  ShiftSwapRequestData,
  SwappableShiftItem,
} from '@/lib/data-service';

// ==============================================================================
// TYPES & DATA CONTRACTS
// ==============================================================================

export type Role = 'owner' | 'admin' | 'employee';
export type PayrollType = 'hourly' | 'monthly';
export type Tab =
  | 'overview'
  | 'schedule'
  | 'approvals'
  | 'payroll'
  | 'checkin'
  | 'settings'
  | 'profile';

export interface UserProfile {
  id: string;
  organizationId?: string;
  employeeCode: string;
  name: string;
  initials: string;
  email: string;
  phone: string;
  role: Role;
  payrollType: PayrollType;
  hourlyRate: number;
  monthlySalary: number;
  allowance: number;
  effectiveDate: string;
  locationName: string;
  googleSub?: string | null;
  googleEmail?: string | null;
  googleLinkedAt?: string | null;
  approvedManagerEmail?: string | null;
}

export type ApprovalItem = ApprovalItemData;

export interface ShopSettingsConfig {
  name: string;
  storeName: string;
  lat: number;
  lng: number;
  radius: number;
  graceMinutes: number;
  maxGpsAccuracy: number;
  roundingMinutes: number;
  requireGeofence: boolean;
  requireOtApproval: boolean;
  holdIncomplete: boolean;
  standardMonthlyDays: number;
  standardDailyHours: number;
  timezone: string;
}

export interface WageHistoryRecord {
  id: string;
  employeeName: string;
  payrollType: PayrollType;
  rate: number;
  effectiveDate: string;
  note: string;
  createdAt: string;
}

const formatMoney = (val: number) =>
  new Intl.NumberFormat('vi-VN').format(Math.round(val)) + 'đ';

const formatHours = (minutes: number) =>
  `${Math.round((minutes / 60) * 10) / 10}h`;

function localDateIso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatShiftRange(startsAt: string, endsAt: string): string {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  const sTime = start.toLocaleTimeString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const eTime = end.toLocaleTimeString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const sDate = start.toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
  const eDate = end.toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
  return eDate !== sDate ? `${sTime} — ${eTime} (+1 ngày)` : `${sTime} — ${eTime}`;
}

function formatShiftSlotVn(startsAt: string, endsAt: string): string {
  const start = new Date(startsAt);
  const datePart = start.toLocaleDateString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  });
  return `${datePart} · ${formatShiftRange(startsAt, endsAt)}`;
}

function formatDurationVi(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} phút`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${m} phút (${h}g)` : `${m} phút (${h}g${String(rem).padStart(2, '0')}p)`;
}

function formatDateTimeVi(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour12: false,
  });
}

function parseGridCellBounds(
  dayIso: string,
  shiftStr: string,
): { startsAt: string; endsAt: string } | null {
  if (!shiftStr || shiftStr === 'OFF') return null;
  const parts = shiftStr.split('–');
  if (parts.length !== 2) return null;
  const sTrim = parts[0].trim();
  const eTrim = parts[1].trim();
  const [sH, sM] = sTrim.split(':').map(Number);
  const [eH, eM] = eTrim.split(':').map(Number);
  if (Number.isNaN(sH) || Number.isNaN(eH)) return null;
  let endDayIso = dayIso;
  if (eH * 60 + (eM || 0) <= sH * 60 + (sM || 0)) {
    const nextDay = new Date(`${dayIso}T12:00:00+07:00`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    endDayIso = nextDay.toISOString().slice(0, 10);
  }
  return {
    startsAt: `${dayIso}T${sTrim}:00+07:00`,
    endsAt: `${endDayIso}T${eTrim}:00+07:00`,
  };
}

function buildShiftDaySplitNote(
  startsAt: string,
  endsAt: string,
  dayMultiplierMap: Map<string, DbDayMultiplier>,
): { hasMultiplier: boolean; text: string } | null {
  const segments = splitShiftByVnDate(startsAt, endsAt);
  if (segments.length === 0) return null;
  const hasMultiplier = segments.some((seg) => {
    const rule = dayMultiplierMap.get(seg.workDate);
    return rule && rule.multiplier !== 1;
  });
  if (segments.length === 1) {
    const dm = dayMultiplierMap.get(segments[0].workDate);
    if (!dm || dm.multiplier === 1) return null;
    return {
      hasMultiplier: true,
      text: `${formatMultiplierVi(dm.multiplier)}${dm.label ? ` · ${dm.label}` : ''}`,
    };
  }
  const parts = segments.map((seg) => {
    const dm = dayMultiplierMap.get(seg.workDate);
    const mult = dm ? dm.multiplier : 1;
    const hText = `${Math.round((seg.minutes / 60) * 10) / 10}g`;
    return `${seg.dateLabel}: ${formatMultiplierVi(mult)} (${hText})`;
  });
  return {
    hasMultiplier,
    text: parts.join(' · '),
  };
}

function formatBusinessError(err: unknown, fallback: string): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message: unknown }).message)
        : '';
  const codeMap: Array<[string, string]> = [
    [
      'OWNER_REQUIRED_FOR_DAY_MULTIPLIER',
      'Chỉ chủ tiệm (Owner) mới được cài hoặc đổi hệ số nhân lương theo ngày.',
    ],
    [
      'TOO_MANY_ATTEMPTS',
      'Quá nhiều lần đăng nhập sai. Vui lòng đợi ít phút trước khi thử lại.',
    ],
    [
      'MANAGER_PORTAL_REQUIRED',
      'Cổng này chỉ dành cho tài khoản nhân viên. Quản lý vui lòng đăng nhập ở cổng quản lý.',
    ],
    [
      'MANAGER_ACCESS_REQUIRED',
      'Phiên quản lý yêu cầu xác thực Cloudflare Access hợp lệ qua cổng quản lý.',
    ],
    ['EMPLOYEE_CODE_REQUIRED', 'Vui lòng nhập mã nhân viên do cửa hàng cấp (không dùng email).'],
    ['DAY_MULTIPLIER_DATES_REQUIRED', 'Vui lòng chọn ít nhất một ngày để áp dụng hệ số.'],
    ['INVALID_DAY_MULTIPLIER', 'Hệ số nhân lương phải lớn hơn 0 và không vượt quá 10×.'],
    [
      'EXPLICIT_PAYABLE_CONFIRMATION_REQUIRED',
      'Thiếu lượt chấm và chưa có giải trình: vui lòng nhập rõ số phút công xác nhận.',
    ],
    [
      'EXPLICIT_PAYABLE_REQUIRED',
      'Thiếu lượt chấm và chưa có giải trình: cần xác nhận rõ số phút công thực tế.',
    ],
    [
      'EXCEEDS_SCHEDULED_SHIFT_MINUTES',
      'Số phút công xác nhận không được vượt quá thời lượng ca theo lịch.',
    ],
    ['INVALID_PAYABLE_RANGE', 'Khoảng thời gian xác nhận giờ công không hợp lệ.'],
    ['INVALID_SWAP_SHIFTS', 'Vui lòng chọn hai ca hợp lệ để hoán đổi.'],
    ['REQUESTER_SHIFT_NOT_OWNED', 'Ca bạn chọn không còn thuộc về bạn.'],
    ['CANNOT_SWAP_WITH_SELF', 'Chỉ có thể đổi ca với đồng nghiệp khác.'],
    ['SHIFT_NOT_SWAPPABLE', 'Một trong hai ca không còn ở trạng thái lịch hợp lệ để đổi.'],
    ['SHIFT_ALREADY_STARTED', 'Không thể đổi ca vì một trong hai ca đã bắt đầu.'],
    ['SHIFT_ALREADY_PUNCHED', 'Không thể đổi ca vì một trong hai ca đã có lượt chấm công.'],
    [
      'SWAP_SCHEDULE_OVERLAP',
      'Sau khi đổi sẽ bị trùng giờ với một ca khác (kể cả ca qua đêm).',
    ],
    ['DUPLICATE_SWAP_REQUEST', 'Đã có yêu cầu đổi cặp ca này đang chờ phản hồi.'],
    ['ONLY_TARGET_CAN_RESPOND', 'Chỉ người được mời đổi ca mới có quyền đồng ý hoặc từ chối.'],
    [
      'SWAP_NOT_PENDING',
      'Yêu cầu đổi ca này không còn ở trạng thái chờ (có thể ca đã đổi hoặc bị hủy).',
    ],
    ['SHIFT_OWNER_CHANGED', 'Người nhận ca của một trong hai ca đã thay đổi, yêu cầu không còn hiệu lực.'],
    ['SHIFT_SCHEDULE_CHANGED', 'Khung giờ ca theo lịch đã thay đổi sau khi gửi yêu cầu.'],
    ['ONLY_REQUESTER_CAN_CANCEL', 'Chỉ người gửi yêu cầu mới có quyền hủy yêu cầu đổi ca này.'],
    ['PAYROLL_LOCKED', 'Kỳ lương đã khóa, không thể thay đổi giờ công.'],
    ['ONLY_MANAGER', 'Chỉ quản lý mới có quyền thực hiện thao tác này.'],
    [
      'ACTIVATION_LINK_INVALID_OR_EXPIRED',
      'Link kích hoạt không hợp lệ, đã hết hạn hoặc đã được sử dụng. Hãy nhờ quản lý cấp lại link mới.',
    ],
    [
      'ACTIVATION_LINK_EMPLOYEE_ONLY',
      'Link kích hoạt nhân viên tuyệt đối không áp dụng cho tài khoản quản lý hoặc chủ tiệm.',
    ],
    [
      'GOOGLE_ACCOUNT_NOT_APPROVED',
      'Tài khoản Google này chưa được liên kết với hồ sơ nhân viên nào của cửa hàng.',
    ],
    [
      'GOOGLE_LINK_PENDING_APPROVAL',
      'Yêu cầu liên kết tài khoản Google của bạn đang chờ chủ tiệm xác nhận 1 lần.',
    ],
    [
      'GOOGLE_IDENTITY_ALREADY_BOUND',
      'Tài khoản Google này đã được gắn với một hồ sơ nhân viên khác.',
    ],
    [
      'GOOGLE_IDENTITY_ALREADY_PENDING',
      'Tài khoản Google này đang có yêu cầu liên kết chờ chủ tiệm duyệt.',
    ],
    [
      'PROFILE_ALREADY_HAS_PENDING_REQUEST',
      'Hồ sơ nhân viên này đang có yêu cầu chờ chủ tiệm xác nhận.',
    ],
    [
      'PROFILE_ALREADY_LINKED_UNLINK_FIRST',
      'Hồ sơ này đã liên kết Gmail. Chủ tiệm cần gỡ liên kết cũ trước khi tạo link mới.',
    ],
    ['GOOGLE_EMAIL_NOT_VERIFIED', 'Email Google chưa được Google xác minh.'],
    [
      'GOOGLE_OAUTH_NOT_CONFIGURED',
      'Chưa cấu hình Google OAuth (Client ID / Secret) cho môi trường này.',
    ],
    [
      'GOOGLE_OAUTH_STATE_EXPIRED',
      'Phiên xác thực Google đã hết hạn. Vui lòng bấm Đăng nhập bằng Google lại.',
    ],
    [
      'GOOGLE_ACCESS_DENIED',
      'Bạn đã hủy chọn tài khoản Google hoặc từ chối quyền đăng nhập.',
    ],
    [
      'MANAGER_PROFILE_NOT_APPROVED',
      'Email Cloudflare Access chưa được gán cho hồ sơ Quản lý/Chủ tiệm đang hoạt động.',
    ],
    [
      'OWNER_REQUIRED_FOR_GOOGLE_APPROVAL',
      'Chỉ Chủ tiệm (Owner) mới có quyền duyệt liên kết tài khoản Google.',
    ],
    [
      'OWNER_REQUIRED_FOR_GOOGLE_REVOKE',
      'Chỉ Chủ tiệm (Owner) mới có quyền đổi Gmail hoặc thu hồi quyền nhân sự.',
    ],
    ['DUPLICATE_GOOGLE_IDENTITY', 'Phát hiện trùng định danh Google, hệ thống đã chặn đăng nhập.'],
    ['INVALID_MANAGER_EMAIL', 'Email Google quản lý không đúng định dạng.'],
    ['PROFILE_NOT_ACTIVE', 'Hồ sơ nhân sự đang tạm khóa hoặc đã bị thu hồi quyền.'],
    [
      'GOOGLE_NONCE_REQUIRED',
      'Thiếu tham số bảo mật phiên Google (nonce). Vui lòng tải lại trang và thử lại.',
    ],
    [
      'GOOGLE_REDIRECT_URI_NOT_ALLOWED',
      'Địa chỉ callback OAuth không khớp danh sách được máy chủ cho phép.',
    ],
    [
      'AUTH_BAN_FAILED',
      'Không khóa được tài khoản xác thực ở máy chủ. Chưa hoàn tất gỡ/thu hồi, vui lòng thử lại an toàn.',
    ],
    [
      'AUTH_UNBAN_FAILED',
      'Đã ghi nhận liên kết trên hồ sơ nhưng chưa mở khóa được tài khoản đăng nhập. Vui lòng bấm duyệt lại.',
    ],
    [
      'SESSION_REVOKE_FAILED',
      'Chưa ngắt hết phiên đăng nhập cũ ở máy chủ. Vui lòng thử thu hồi lại ngay.',
    ],
  ];
  for (const [code, text] of codeMap) {
    if (raw.includes(code)) return text;
  }
  return raw || fallback;
}

const SHOP_COORDINATES = { lat: 10.7932193, lng: 106.7037517 }; // Meehoasg - Tiệm Hoa Tươi Bình Thạnh

function mapDbProfileToUser(
  p: DbProfile,
  locationName: string = 'Meehoasg - Tiệm Hoa Tươi Bình Thạnh',
): UserProfile {
  return {
    id: p.id,
    organizationId: p.organization_id,
    employeeCode: p.employee_code || 'NV',
    name: p.full_name || 'Nhân viên',
    initials: (p.full_name || 'NV').slice(0, 2).toUpperCase(),
    email: p.email || '',
    phone: p.phone || '',
    role: p.role,
    payrollType: p.payroll_type,
    hourlyRate: Number(p.hourly_rate ?? 0),
    monthlySalary: Number(p.monthly_salary ?? 0),
    allowance: 0,
    effectiveDate: p.effective_date || localDateIso(new Date()),
    locationName,
    googleSub: p.google_sub ?? null,
    googleEmail: p.google_email ?? null,
    googleLinkedAt: p.google_linked_at ?? null,
    approvedManagerEmail: p.approved_manager_email ?? null,
  };
}

function getWeekDays(referenceDate: Date = new Date()) {
  const current = new Date(referenceDate);
  const day = current.getDay();
  const diff = current.getDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(current.setDate(diff));

  const days = [];
  const todayStr = localDateIso(new Date());
  const dayNames = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const iso = localDateIso(d);
    const [, month, dt] = iso.split('-');
    days.push({
      short: dayNames[i],
      date: `${dt}/${month}`,
      iso,
      today: iso === todayStr,
    });
  }
  return days;
}

// ==============================================================================
// LOGIN SCREEN COMPONENT (MANDATORY AUTHENTICATION)
// ==============================================================================

function LoginScreen({
  onLoginSuccess,
  storeName,
  externalError,
}: {
  onLoginSuccess: (userProfile: UserProfile) => void;
  storeName: string;
  externalError?: string | null;
}) {
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [showLegacyManagerForm, setShowLegacyManagerForm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activationToken, setActivationToken] = useState<string | null>(null);
  const [pendingClaimedEmail, setPendingClaimedEmail] = useState<string | null>(null);
  const [googleAuthEnabled, setGoogleAuthEnabled] = useState<boolean>(false);
  const [inAppBrowser, setInAppBrowser] = useState<InAppBrowserInfo>({
    isInApp: false,
    appName: null,
  });
  const [copiedInAppLink, setCopiedInAppLink] = useState(false);
  const [mockGoogleAccounts, setMockGoogleAccounts] = useState<MockGoogleTestAccount[]>([]);
  const employeePortal = isEmployeePortalMode();
  const visibleError = errorMsg || externalError || null;

  useEffect(() => {
    let mounted = true;
    void Promise.resolve().then(async () => {
      if (!mounted) return;
      const detectedInApp = detectInAppBrowser();
      setInAppBrowser(detectedInApp);
      const cb = extractAndStripOAuthCallbackParams();
      const token = extractAndStripActivationToken();

      const cfg = await fetchGoogleAuthConfig();
      if (mounted) setGoogleAuthEnabled(cfg.googleAuthEnabled);

      if (isMockAcceptanceEnabled()) {
        const items = await listMockGoogleTestAccounts();
        if (mounted) setMockGoogleAccounts(items);
      }

      if (!mounted) return;

      if (cb?.error) {
        setErrorMsg(
          formatBusinessError(
            new Error(cb.error === 'access_denied' ? 'GOOGLE_ACCESS_DENIED' : cb.error),
            'Không thể xác thực Google',
          ),
        );
        if (token && employeePortal) setActivationToken(token);
        return;
      }

      if (cb?.code && cb?.state) {
        setLoading(true);
        setErrorMsg(null);
        try {
          const result = await completeGoogleOAuthCallback({ code: cb.code, state: cb.state });
          if (!mounted) return;
          if (result.kind === 'pending_approval') {
            setPendingClaimedEmail(result.googleEmail);
            setActivationToken(null);
            return;
          }
          const sess = await getSession();
          if (sess?.user) {
            const prof = await fetchProfile(sess.user.id);
            if (!prof) {
              setErrorMsg('Tài khoản Google này chưa gắn hồ sơ đang hoạt động.');
              return;
            }
            if (employeePortal && prof.role !== 'employee') {
              await signOut();
              setErrorMsg(
                formatBusinessError(
                  new Error('MANAGER_PORTAL_REQUIRED'),
                  'Vui lòng dùng cổng quản lý.',
                ),
              );
              return;
            }
            onLoginSuccess(mapDbProfileToUser(prof, storeName));
          }
        } catch (err: unknown) {
          if (mounted) {
            setErrorMsg(formatBusinessError(err, 'Không hoàn tất được xác thực Google'));
          }
        } finally {
          if (mounted) setLoading(false);
        }
        return;
      }

      if (token && employeePortal) {
        setActivationToken(token);
        if (isMockAcceptanceEnabled()) {
          const status = await validateMockActivationTokenStatus(token);
          if (mounted && !status.valid) {
            setErrorMsg(
              formatBusinessError(
                new Error(status.reason || 'ACTIVATION_LINK_INVALID_OR_EXPIRED'),
                'Link kích hoạt không hợp lệ hoặc đã hết hạn.',
              ),
            );
          }
        }
      }
    });

    return () => {
      mounted = false;
    };
  }, [employeePortal, onLoginSuccess, storeName]);

  const finishAuthenticatedLogin = async () => {
    const sess = await getSession();
    if (!sess?.user) {
      setErrorMsg('Không tạo được phiên đăng nhập.');
      return;
    }
    const prof = await fetchProfile(sess.user.id);
    if (!prof) {
      setErrorMsg('Tài khoản chưa được liên kết hồ sơ đang hoạt động trong MEEHOA.');
      return;
    }
    if (employeePortal && prof.role !== 'employee') {
      await signOut();
      setErrorMsg(
        'Cổng này chỉ dành cho tài khoản nhân viên. Quản lý vui lòng đăng nhập ở cổng quản lý.',
      );
      return;
    }
    onLoginSuccess(mapDbProfileToUser(prof, storeName));
  };

  const handleEmployeeGoogleSignIn = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      await startGoogleOAuthFlow({
        mode: activationToken ? 'claim_activation' : 'employee_google_login',
        ...(activationToken ? { activationToken } : {}),
      });
    } catch (err: unknown) {
      setErrorMsg(formatBusinessError(err, 'Không mở được đăng nhập Google'));
      setLoading(false);
    }
  };

  const handleManagerGoogleAccessLogin = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      await signInManagerWithAccess();
      await finishAuthenticatedLogin();
    } catch (err: unknown) {
      setErrorMsg(formatBusinessError(err, 'Không thể xác thực cổng quản lý'));
    } finally {
      setLoading(false);
    }
  };

  const handleMockGoogleAction = async (mockEmail: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      if (activationToken && employeePortal) {
        const claimed = await claimMockActivationWithGoogle(activationToken, mockEmail);
        setPendingClaimedEmail(claimed.googleEmail);
        setActivationToken(null);
        return;
      }
      await signInMockGoogleAccount(mockEmail, employeePortal ? 'employee' : 'manager');
      await finishAuthenticatedLogin();
    } catch (err: unknown) {
      setErrorMsg(formatBusinessError(err, 'Không thể xác thực tài khoản Google giả lập'));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!loginId.trim() || !password.trim()) {
      setErrorMsg('Vui lòng điền đầy đủ mã đăng nhập và mật khẩu');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await signIn(loginId.trim(), password);
      if (data?.session?.user) {
        await finishAuthenticatedLogin();
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Đăng nhập không thành công';
      if (msg.includes('Invalid login credentials')) {
        setErrorMsg('Mã đăng nhập hoặc mật khẩu không chính xác. Vui lòng kiểm tra lại.');
      } else {
        setErrorMsg(formatBusinessError(err, msg));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleDemoRoleLogin = async (employeeCode: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await signInMockDemo(employeeCode);
      if (data?.session?.user) {
        await finishAuthenticatedLogin();
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Không vào nhanh được tài khoản thử');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#fffaf5] flex flex-col justify-center items-center px-4 py-10 relative overflow-hidden">
      <div className="absolute -top-32 -left-32 w-96 h-96 bg-emerald-100/60 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute -bottom-32 -right-32 w-96 h-96 bg-amber-100/60 rounded-full blur-3xl pointer-events-none" />

      <div className="w-full max-w-md relative z-10">
        <div className="text-center mb-7">
          <div className="inline-flex items-center justify-center size-20 rounded-3xl bg-[#176448] text-white shadow-xl shadow-emerald-950/20 mb-4 ring-8 ring-emerald-50">
            <span className="text-3xl font-extrabold tracking-tight">M</span>
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-[#17231d]">MEEHOA TIME</h1>
          <p className="text-xs font-semibold text-emerald-800 mt-1 uppercase tracking-widest">
            {storeName}
          </p>
          <p className="text-xs text-muted-foreground mt-2 max-w-xs mx-auto">
            {employeePortal
              ? 'Cổng nhân viên · Đăng nhập bằng Google để xem lịch & chấm công GPS'
              : 'Cổng quản lý · Bảo vệ Cloudflare Access & kiểm quyền máy chủ'}
          </p>
        </div>

        <div className="rounded-[32px] border border-emerald-100 bg-white/95 p-7 shadow-xl backdrop-blur-md">
          {pendingClaimedEmail ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto grid size-14 place-items-center rounded-2xl bg-emerald-100 text-emerald-800">
                <CheckCircle2 className="size-7" />
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                  Yêu cầu đang chờ xác nhận
                </p>
                <h2 className="mt-1 text-lg font-bold text-foreground">
                  Đã gửi yêu cầu liên kết Google
                </h2>
                <p className="mt-2 text-xs leading-5 text-muted-foreground">
                  Email đã xác minh với Google:{' '}
                  <strong className="text-foreground">{pendingClaimedEmail}</strong>
                </p>
              </div>
              <div className="rounded-2xl border border-amber-200 bg-amber-50/90 p-3.5 text-left text-xs text-amber-950">
                <p className="font-bold">Chủ tiệm cần xác nhận 1 lần trước khi bạn sử dụng</p>
                <p className="mt-1 leading-5">
                  Trong lúc chờ duyệt, hệ thống giữ an toàn tuyệt đối và chưa mở xem lịch làm, bảng lương hay chấm công.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPendingClaimedEmail(null);
                  setPendingActivationToken(null);
                  setActivationToken(null);
                  setErrorMsg(null);
                }}
                className="flex h-11 w-full items-center justify-center rounded-2xl border bg-background px-4 text-xs font-bold hover:bg-muted transition"
              >
                Quay lại màn hình đăng nhập
              </button>
            </div>
          ) : (
            <>
              <div className="mb-5">
                <h2 className="text-lg font-bold text-foreground">
                  {activationToken && employeePortal
                    ? 'Kích hoạt tài khoản nhân viên'
                    : employeePortal
                      ? 'Đăng nhập nhân viên'
                      : 'Đăng nhập Chủ tiệm / Quản lý'}
                </h2>
                <p className="text-xs text-muted-foreground mt-1 leading-5">
                  {activationToken && employeePortal
                    ? 'Chọn tài khoản Google cá nhân của bạn để gửi yêu cầu liên kết chờ chủ tiệm duyệt 1 lần.'
                    : employeePortal
                      ? 'Bấm Đăng nhập bằng Google. Không cần nhớ mã nhân viên, mật khẩu hay nhập mã OTP.'
                      : 'Một chạm nhận phiên quản lý từ chứng chỉ Cloudflare Access (Google hoặc OTP dự phòng).'}
                </p>
              </div>

              {visibleError && (
                <div className="mb-5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-medium text-rose-700 flex items-start gap-2.5">
                  <AlertCircle className="size-4 shrink-0 mt-0.5" />
                  <span>{visibleError}</span>
                </div>
              )}

              {employeePortal ? (
                <div className="space-y-4">
                  {inAppBrowser.isInApp && (
                    <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-2">
                      <p className="font-bold">
                        Vui lòng mở bằng Safari hoặc Chrome để đăng nhập Google
                      </p>
                      <p className="leading-5">
                        Bạn đang mở từ trình duyệt bên trong{' '}
                        <strong>{inAppBrowser.appName || 'ứng dụng nhắn tin'}</strong> (Google
                        chặn đăng nhập bên trong khung chat).{' '}
                        {activationToken
                          ? 'Link kích hoạt 1 lần của bạn vẫn còn nguyên vẹn và chưa bị trừ lượt.'
                          : ''}
                      </p>
                      <p className="leading-5 text-amber-900">
                        Bấm nút menu góc màn hình → chọn <strong>Mở bằng Safari / Chrome</strong>,
                        hoặc sao chép link dưới đây rồi dán sang Safari / Chrome:
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          if (typeof window !== 'undefined' && navigator?.clipboard) {
                            void navigator.clipboard.writeText(window.location.href).then(() => {
                              setCopiedInAppLink(true);
                              setTimeout(() => setCopiedInAppLink(false), 2500);
                            });
                          }
                        }}
                        className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-amber-400 bg-white px-3 text-xs font-bold text-amber-950 hover:bg-amber-100 transition cursor-pointer"
                      >
                        {copiedInAppLink ? (
                          <>
                            <Check className="size-3.5 text-emerald-700" />
                            <span>Đã chép link — hãy dán vào Safari / Chrome</span>
                          </>
                        ) : (
                          <>
                            <Copy className="size-3.5" />
                            <span>Sao chép link để mở bằng Safari / Chrome</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}

                  {import.meta.env.VITE_MOCK_ACCEPTANCE !== '1' ? (
                    <button
                      type="button"
                      disabled={loading || !googleAuthEnabled || inAppBrowser.isInApp}
                      onClick={() => void handleEmployeeGoogleSignIn()}
                      className="flex h-12 w-full items-center justify-center gap-2.5 rounded-2xl bg-[#176448] px-5 text-sm font-bold text-white shadow-md hover:bg-[#124d37] transition active:scale-[0.99] disabled:opacity-60 cursor-pointer"
                    >
                      <Mail className="size-4" />
                      <span>
                        {loading
                          ? 'Đang chuyển tới Google...'
                          : activationToken
                            ? 'Chọn tài khoản Google để gửi yêu cầu'
                            : 'Đăng nhập bằng Google'}
                      </span>
                    </button>
                  ) : (
                    <div className="rounded-2xl border border-amber-200 bg-amber-50/90 p-3.5 space-y-2.5">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-amber-900">
                        {activationToken
                          ? 'Giả lập Google OAuth (Mock) · Chọn Gmail để gửi yêu cầu liên kết'
                          : 'Giả lập Google Sign-In (Local Mock · Không nối kho thật)'}
                      </p>
                      <div className="space-y-1.5">
                        {mockGoogleAccounts.map((acc) => (
                          <button
                            key={acc.id}
                            type="button"
                            disabled={loading}
                            onClick={() => void handleMockGoogleAction(acc.email)}
                            className="flex w-full items-center justify-between rounded-xl border border-amber-300 bg-white px-3 py-2 text-left text-xs hover:bg-amber-100/70 transition disabled:opacity-60 cursor-pointer"
                          >
                            <div className="min-w-0 pr-2">
                              <p className="font-bold text-foreground truncate">{acc.label}</p>
                              <p className="text-[11px] text-muted-foreground truncate">{acc.email}</p>
                            </div>
                            <span className="shrink-0 rounded-lg bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900">
                              {activationToken ? 'Gửi yêu cầu' : 'Chọn'}
                            </span>
                          </button>
                        ))}
                      </div>
                      {!activationToken && (
                        <div className="pt-2 border-t border-amber-200/80 flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => {
                              setErrorMsg(null);
                              setActivationToken('mock-activate-nv02-valid');
                            }}
                            className="rounded-xl border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                          >
                            Mở link kích hoạt (NV02)
                          </button>
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => {
                              setActivationToken('mock-activate-expired');
                              setErrorMsg(
                                formatBusinessError(
                                  new Error('ACTIVATION_LINK_INVALID_OR_EXPIRED'),
                                  'Link kích hoạt đã hết hạn.',
                                ),
                              );
                            }}
                            className="rounded-xl border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                          >
                            Thử link hết hạn
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {!googleAuthEnabled && import.meta.env.VITE_MOCK_ACCEPTANCE !== '1' && (
                    <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                      Google OAuth chưa được kích hoạt trên máy chủ cho môi trường này. Vui lòng hoàn tất cấu hình Google Client ID/Secret trước khi nhân viên sử dụng.
                    </p>
                  )}

                  {activationToken && (
                    <button
                      type="button"
                      onClick={() => {
                        setPendingActivationToken(null);
                        setActivationToken(null);
                        setErrorMsg(null);
                      }}
                      className="flex h-10 w-full items-center justify-center rounded-2xl border bg-background px-4 text-xs font-bold text-muted-foreground hover:bg-muted transition"
                    >
                      Hủy kích hoạt · Quay lại đăng nhập
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void handleManagerGoogleAccessLogin()}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#176448] px-5 text-sm font-bold text-white shadow-md hover:bg-[#124d37] transition active:scale-[0.99] disabled:opacity-60 cursor-pointer"
                  >
                    <ShieldCheck className="size-4" />
                    <span>
                      {loading
                        ? 'Đang xác thực phiên quản lý...'
                        : import.meta.env.VITE_MOCK_ACCEPTANCE === '1'
                          ? 'Vào Chủ tiệm (Access + Google giả lập)'
                          : 'Tiếp tục với Google (Cloudflare Access)'}
                    </span>
                  </button>

                  {import.meta.env.VITE_MOCK_ACCEPTANCE === '1' && (
                    <div className="rounded-2xl border border-amber-200 bg-amber-50/90 p-3.5">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
                        Chế độ thử nhanh vai trò (Local Mock)
                      </p>
                      <div className="mt-2 grid grid-cols-3 gap-2">
                        {[
                          { code: 'QL01', label: 'Chủ tiệm (QL01)' },
                          { code: 'NV01', label: 'NV giờ (NV01)' },
                          { code: 'NV02', label: 'NV tháng (NV02)' },
                        ].map((demo) => (
                          <button
                            key={demo.code}
                            type="button"
                            disabled={loading}
                            onClick={() => void handleDemoRoleLogin(demo.code)}
                            className="rounded-xl border border-amber-300 bg-white px-2 py-2 text-[11px] font-bold text-amber-900 hover:bg-amber-100 transition disabled:opacity-60 cursor-pointer"
                          >
                            {demo.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="pt-2 border-t">
                    <button
                      type="button"
                      onClick={() => setShowLegacyManagerForm((v) => !v)}
                      className="text-xs font-semibold text-muted-foreground hover:text-foreground transition"
                    >
                      {showLegacyManagerForm
                        ? 'Ẩn đăng nhập dự phòng bằng mã'
                        : 'Đăng nhập dự phòng (mã quản lý & mật khẩu)'}
                    </button>

                    {showLegacyManagerForm && (
                      <form onSubmit={handleSubmit} className="mt-3 space-y-3">
                        <div>
                          <label htmlFor="login-id" className="block text-xs font-bold text-foreground mb-1">
                            Mã quản lý
                          </label>
                          <input
                            id="login-id"
                            type="text"
                            autoCapitalize="characters"
                            required
                            value={loginId}
                            onChange={(e) => setLoginId(e.target.value.toUpperCase())}
                            placeholder="Ví dụ: QL01"
                            className="h-11 w-full rounded-2xl border border-input bg-background px-4 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
                          />
                        </div>
                        <div>
                          <label htmlFor="login-password" className="block text-xs font-bold text-foreground mb-1">
                            Mật khẩu
                          </label>
                          <input
                            id="login-password"
                            type="password"
                            required
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="••••••••"
                            className="h-11 w-full rounded-2xl border border-input bg-background px-4 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={loading}
                          className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl border bg-background px-4 text-xs font-bold hover:bg-muted transition disabled:opacity-60"
                        >
                          <Lock className="size-3.5" />
                          <span>Đăng nhập dự phòng</span>
                        </button>
                      </form>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          <div className="mt-6 pt-5 border-t text-center text-xs text-muted-foreground">
            <p>Cần link kích hoạt mới hoặc đổi Gmail?</p>
            <p className="mt-1 font-semibold text-emerald-800">
              Liên hệ Chủ tiệm để cấp link riêng hoặc duyệt liên kết
            </p>
          </div>
        </div>

        <div className="mt-6 text-center text-[11px] text-muted-foreground">
          {import.meta.env.VITE_MOCK_ACCEPTANCE === '1'
            ? 'Môi trường xem thử dữ liệu giả · Không nối kho thật'
            : 'Được bảo mật bởi Supabase Cloud (Singapore) · GPS Bán kính 120m'}
        </div>
      </div>
    </div>
  );
}

// ==============================================================================
// MAIN APP COMPONENT
// ==============================================================================

export default function Home() {
  const [activeUser, setActiveUser] = useState<UserProfile | null>(null);
  const [currentUserProfile, setCurrentUserProfile] = useState<UserProfile | null>(null);
  const [authChecking, setAuthChecking] = useState(true);

  const [tab, setTab] = useState<Tab>('overview');
  const [toast, setToast] = useState<string>('');
  const [portalError, setPortalError] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [staffList, setStaffList] = useState<UserProfile[]>([]);
  const [wageHistories, setWageHistories] = useState<WageHistoryRecord[]>([]);

  const [shopSettings, setShopSettings] = useState<ShopSettingsConfig>({
    name: 'MEEHOA TIME',
    storeName: 'Meehoasg - Tiệm Hoa Tươi Bình Thạnh',
    lat: SHOP_COORDINATES.lat,
    lng: SHOP_COORDINATES.lng,
    radius: 120,
    graceMinutes: 5,
    maxGpsAccuracy: 150,
    roundingMinutes: 0,
    requireGeofence: true,
    requireOtApproval: true,
    holdIncomplete: true,
    standardMonthlyDays: 26,
    standardDailyHours: 8,
    timezone: 'Asia/Ho_Chi_Minh',
  });

  const [currentWeekOffset, setCurrentWeekOffset] = useState(0);
  const weekDays = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + currentWeekOffset * 7);
    return getWeekDays(d);
  }, [currentWeekOffset]);

  const [scheduleGrid, setScheduleGrid] = useState<Record<string, string[]>>({});
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [swappableShifts, setSwappableShifts] = useState<SwappableShiftItem[]>([]);
  const [shiftSwaps, setShiftSwaps] = useState<ShiftSwapRequestData[]>([]);
  const [dayMultipliers, setDayMultipliers] = useState<DbDayMultiplier[]>([]);
  const [dayMultiplierHistories, setDayMultiplierHistories] = useState<DbDayMultiplierHistory[]>([]);
  const [currentPeriod, setCurrentPeriod] = useState<DbPayrollPeriod | null>(null);
  const [payrollLocked, setPayrollLocked] = useState(false);
  const loadedUserIdRef = useRef<string | null>(null);
  const [payrollLines, setPayrollLines] = useState<DbPayrollLine[]>([]);

  const checkAuthAndLoad = useCallback(async () => {
    const session = await getSession();
    if (session?.user) {
      const prof = await fetchProfile(session.user.id);
      if (prof) {
        if (isEmployeePortalMode() && prof.role !== 'employee') {
          await signOut();
          loadedUserIdRef.current = null;
          setActiveUser(null);
          setCurrentUserProfile(null);
          setPortalError(
            'Cổng nhân viên chỉ dành cho tài khoản nhân viên. Quản lý vui lòng đăng nhập ở cổng quản lý.',
          );
          setAuthChecking(false);
          return;
        }
        setPortalError(null);
        const loc = await fetchShopLocation();
        const st = await fetchShopSettings();

        if (loc) {
          setShopSettings((prev) => ({
            ...prev,
            storeName: loc.name,
            lat: loc.latitude,
            lng: loc.longitude,
            radius: loc.radius_meters || 120,
          }));
        }
        if (st) {
          setShopSettings((prev) => ({
            ...prev,
            graceMinutes: st.grace_minutes,
            maxGpsAccuracy: st.max_gps_accuracy_meters || 150,
            roundingMinutes: st.rounding_minutes,
            requireGeofence: st.require_geofence,
            requireOtApproval: st.require_ot_approval,
            holdIncomplete: st.hold_incomplete_attendance,
            standardMonthlyDays: st.standard_monthly_days,
            standardDailyHours: st.standard_daily_hours,
          }));
        }

        const user = mapDbProfileToUser(prof, loc?.name);
        const isNewUser = loadedUserIdRef.current !== user.id;
        loadedUserIdRef.current = user.id;
        if (isNewUser) {
          setTab(user.role === 'owner' || user.role === 'admin' ? 'overview' : 'checkin');
        }
        setActiveUser(user);
        setCurrentUserProfile(user);

        if (user.role === 'owner' || user.role === 'admin') {
          const allProfs = await fetchStaffProfiles();
          const mappedStaff = allProfs.map((p) => mapDbProfileToUser(p, loc?.name));
          setStaffList(mappedStaff);

          const approvalsData = await fetchPendingApprovals(prof.organization_id);
          setApprovals(approvalsData);

          const [dmList, dmHistories] = await Promise.all([
            fetchDayMultipliers(prof.organization_id),
            fetchDayMultiplierHistories(prof.organization_id),
          ]);
          setDayMultipliers(dmList);
          setDayMultiplierHistories(dmHistories);

          const period = await refreshPayrollPeriod();
          setCurrentPeriod(period);
          setPayrollLocked(period?.status === 'locked' || period?.status === 'paid');
          if (period) setPayrollLines(await fetchPayrollLines(period.id));

          const histories = await fetchWageHistories(prof.organization_id);
          const nameById = new Map(mappedStaff.map((s) => [s.id, s.name]));
          setWageHistories(
            histories.map((h) => ({
              id: h.id,
              employeeName: nameById.get(h.employee_id) || 'Nhân viên',
              payrollType: h.payroll_type,
              rate: h.payroll_type === 'hourly' ? Number(h.hourly_rate) : Number(h.monthly_salary),
              effectiveDate: h.effective_date,
              note: h.note || 'Điều chỉnh mức lương',
              createdAt: h.created_at.slice(0, 10),
            })),
          );
        } else {
          setStaffList([user]);
          const dmList = await fetchDayMultipliers(prof.organization_id);
          setDayMultipliers(dmList);
          setDayMultiplierHistories([]);
          const period = await fetchCurrentPayrollPeriod(prof.organization_id);
          setCurrentPeriod(period);
          setPayrollLocked(period?.status === 'locked' || period?.status === 'paid');
          if (period) setPayrollLines(await fetchPayrollLines(period.id));
        }
      } else {
        loadedUserIdRef.current = null;
        setActiveUser(null);
        setCurrentUserProfile(null);
      }
    } else {
      loadedUserIdRef.current = null;
      setActiveUser(null);
      setCurrentUserProfile(null);
    }
    setAuthChecking(false);
  }, []);

  // Check auth session on mount
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(async () => {
      if (active) {
        await checkAuthAndLoad();
      }
    });

    const client = supabase;
    if (isMockAcceptanceEnabled() || !hasSupabase || !client) return;

    const { data: authSub } = client.auth.onAuthStateChange((event, session) => {
      if (event === 'TOKEN_REFRESHED') return;
      if (session?.user) {
        void checkAuthAndLoad();
      } else {
        loadedUserIdRef.current = null;
        setActiveUser(null);
        setCurrentUserProfile(null);
      }
    });

    return () => {
      active = false;
      authSub?.subscription.unsubscribe();
    };
  }, [checkAuthAndLoad]);

  // Load shifts + swappable shifts + swap requests into state
  const refreshScheduleAndSwaps = useCallback(async () => {
    const orgId = activeUser?.organizationId;
    if (!orgId || staffList.length === 0) return;

    const rangeStart = `${weekDays[0].iso}T00:00:00+07:00`;
    const rangeEnd = `${weekDays[6].iso}T23:59:59+07:00`;
    const swapFromIso = new Date(
      Math.min(Date.now() - 86_400_000, new Date(rangeStart).getTime()),
    ).toISOString();
    const swapToIso = new Date(
      Math.max(Date.now() + 45 * 86_400_000, new Date(rangeEnd).getTime()),
    ).toISOString();

    const [shifts, nextSwappable, nextSwaps] = await Promise.all([
      fetchShiftsForRange(orgId, rangeStart, rangeEnd),
      fetchSwappableShifts(swapFromIso, swapToIso),
      fetchMyShiftSwaps(orgId),
    ]);

    const newGrid: Record<string, string[]> = {};
    for (const m of staffList) {
      newGrid[m.name] = Array(7).fill('OFF');
    }

    for (const s of shifts) {
      const member = staffList.find((m) => m.id === s.employee_id);
      if (!member) continue;
      const shiftStart = new Date(s.starts_at);
      const shiftEnd = new Date(s.ends_at);
      const shiftIso = shiftStart.toLocaleDateString('en-CA', {
        timeZone: 'Asia/Ho_Chi_Minh',
      });
      const dayIdx = weekDays.findIndex((d) => d.iso === shiftIso);
      if (dayIdx >= 0 && dayIdx < 7) {
        const sTime = shiftStart.toLocaleTimeString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
        const eTime = shiftEnd.toLocaleTimeString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
        newGrid[member.name][dayIdx] = `${sTime}–${eTime}`;
      }
    }

    setScheduleGrid(newGrid);
    setSwappableShifts(nextSwappable);
    setShiftSwaps(nextSwaps);
  }, [activeUser?.organizationId, staffList, weekDays]);

  useEffect(() => {
    let isCancelled = false;
    if (!activeUser?.organizationId || staffList.length === 0) return;

    void (async () => {
      if (isCancelled) return;
      await refreshScheduleAndSwaps();
    })();

    return () => {
      isCancelled = true;
    };
  }, [activeUser?.organizationId, staffList, weekDays, refreshScheduleAndSwaps]);

  // Realtime subscription for live business sync
  useEffect(() => {
    const client = supabase;
    if (isMockAcceptanceEnabled() || !hasSupabase || !client || !activeUser?.organizationId) return;

    const orgId = activeUser.organizationId;
    const isMgr = activeUser.role === 'owner' || activeUser.role === 'admin';

    const channel = client
      .channel('meehoa-live-sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'attendance_events' },
        () => {
          setToast('Có lượt chấm công mới ghi nhận');
          if (isMgr) void fetchPendingApprovals(orgId).then(setApprovals);
          void refreshScheduleAndSwaps();
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'overtime_requests' },
        () => {
          if (isMgr) void fetchPendingApprovals(orgId).then(setApprovals);
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'attendance_exceptions' },
        () => {
          if (isMgr) void fetchPendingApprovals(orgId).then(setApprovals);
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'explanations' },
        () => {
          if (isMgr) void fetchPendingApprovals(orgId).then(setApprovals);
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'shifts' },
        () => {
          void refreshScheduleAndSwaps();
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'shift_swap_requests' },
        () => {
          void refreshScheduleAndSwaps();
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'day_multipliers' },
        () => {
          void fetchDayMultipliers(orgId).then(setDayMultipliers);
          if (isMgr) void fetchDayMultiplierHistories(orgId).then(setDayMultiplierHistories);
        },
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }, [activeUser?.organizationId, activeUser?.role, refreshScheduleAndSwaps]);

  // Auto clear toast
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const isActiveManager =
    activeUser?.role === 'owner' || activeUser?.role === 'admin';
  const visiblePayrollLines = isActiveManager
    ? payrollLines
    : payrollLines.filter((line) => line.employee_id === activeUser?.id);

  const pendingApprovalsCount = approvals.filter((a) => a.status === 'pending').length;
  const incomingSwapCount = shiftSwaps.filter(
    (s) => s.target_employee_id === activeUser?.id && s.status === 'pending',
  ).length;
  const pendingAmount = visiblePayrollLines.reduce(
    (sum, line) => sum + Number(line.pending_amount || 0),
    0,
  );
  const confirmedFund = visiblePayrollLines.reduce(
    (sum, line) => sum + Number(line.gross_amount || 0),
    0,
  );

  const handleDecideApproval = async (
    id: string,
    approved: boolean,
    options?: ReviewApprovalOptions,
  ) => {
    if (!activeUser?.organizationId) return;
    const item = approvals.find((a) => a.id === id);
    if (!item) return;

    try {
      await reviewApproval(item, approved, activeUser.id, activeUser.organizationId, options);
      if (!approved) {
        setToast('Đã từ chối yêu cầu, giữ nguyên giờ chấm gốc và lịch chuẩn.');
      } else if (item.kind === 'overtime') {
        const mins = options?.approvedMinutes ?? item.proposedMinutes ?? 0;
        setToast(`Đã duyệt ${mins} phút tăng ca (giờ chấm gốc giữ nguyên).`);
      } else {
        const mins = options?.confirmedMinutes ?? item.proposedMinutes;
        setToast(
          mins !== undefined
            ? `Đã xác nhận ${formatDurationVi(mins)} giờ công từ dữ liệu thực tế.`
            : 'Đã xác nhận ngoại lệ chấm công, giờ chấm gốc giữ nguyên.',
        );
      }
      const updated = await fetchPendingApprovals(activeUser.organizationId);
      setApprovals(updated);
      const period = await refreshPayrollPeriod();
      setCurrentPeriod(period);
      setPayrollLocked(period?.status === 'locked' || period?.status === 'paid');
      if (period) setPayrollLines(await fetchPayrollLines(period.id));
    } catch (err: unknown) {
      setToast('Lỗi duyệt: ' + formatBusinessError(err, 'Không thể xử lý yêu cầu duyệt'));
    }
  };

  const handleRequestShiftSwap = async (input: {
    requesterShiftId: string;
    targetShiftId: string;
    note?: string;
  }) => {
    try {
      await requestShiftSwap(input);
      await refreshScheduleAndSwaps();
      setToast('Đã gửi yêu cầu đổi ca cho đồng nghiệp. Lịch chỉ đổi khi người nhận đồng ý.');
    } catch (err: unknown) {
      setToast(formatBusinessError(err, 'Không thể gửi yêu cầu đổi ca'));
      throw err;
    }
  };

  const handleRespondShiftSwap = async (input: {
    swapId: string;
    decision: 'accepted' | 'rejected';
    note?: string;
  }) => {
    try {
      await respondShiftSwap(input);
      await refreshScheduleAndSwaps();
      setToast(
        input.decision === 'accepted'
          ? 'Đã đồng ý đổi ca — lịch làm của hai nhân viên đã hoán đổi.'
          : 'Đã từ chối yêu cầu đổi ca — giữ nguyên lịch làm việc.',
      );
    } catch (err: unknown) {
      const msg = formatBusinessError(err, 'Không thể phản hồi yêu cầu đổi ca');
      setToast(msg);
      await refreshScheduleAndSwaps();
      throw err;
    }
  };

  const handleCancelShiftSwap = async (input: { swapId: string; note?: string }) => {
    try {
      await cancelShiftSwap(input);
      await refreshScheduleAndSwaps();
      setToast('Đã hủy yêu cầu đổi ca — giữ nguyên lịch làm việc.');
    } catch (err: unknown) {
      const msg = formatBusinessError(err, 'Không thể hủy yêu cầu đổi ca');
      setToast(msg);
      await refreshScheduleAndSwaps();
      throw err;
    }
  };

  const handleSelectRole = (user: UserProfile) => {
    setActiveUser(user);
    if (
      user.role === 'employee' &&
      (tab === 'overview' || tab === 'approvals' || tab === 'settings')
    ) {
      setTab('checkin');
    }
    setAuthModalOpen(false);
    setToast(`Đã chuyển sang tài khoản: ${user.name} (${user.role.toUpperCase()})`);
  };

  const handleSaveSchedule = async () => {
    if (!activeUser?.organizationId) return;
    try {
      setToast('Đang lưu lịch phân ca vào Supabase...');
      const shiftsToInsert: Array<{
        employee_id: string;
        location_id: string | null;
        starts_at: string;
        ends_at: string;
        note?: string;
      }> = [];

      const affectedEmployeeIds: string[] = [];

      for (const member of staffList) {
        affectedEmployeeIds.push(member.id);
        const memberShifts = scheduleGrid[member.name] || [];
        for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
          const shiftStr = memberShifts[dayIndex];
          if (shiftStr && shiftStr !== 'OFF') {
            const parts = shiftStr.split('–');
            if (parts.length === 2) {
              const dayIso = weekDays[dayIndex].iso;
              const sTrim = parts[0].trim();
              const eTrim = parts[1].trim();
              const [sH, sM] = sTrim.split(':').map(Number);
              const [eH, eM] = eTrim.split(':').map(Number);
              let endDayIso = dayIso;
              if (eH * 60 + (eM || 0) <= sH * 60 + (sM || 0)) {
                const nextDay = new Date(`${dayIso}T12:00:00+07:00`);
                nextDay.setDate(nextDay.getDate() + 1);
                endDayIso = localDateIso(nextDay);
              }
              const starts_at = `${dayIso}T${sTrim}:00+07:00`;
              const ends_at = `${endDayIso}T${eTrim}:00+07:00`;
              shiftsToInsert.push({
                employee_id: member.id,
                location_id: null,
                starts_at,
                ends_at,
                note: `Ca ${member.name} (${shiftStr})`,
              });
            }
          }
        }
      }

      const rangeStartIso = `${weekDays[0].iso}T00:00:00+07:00`;
      const rangeEndIso = `${weekDays[6].iso}T23:59:59+07:00`;

      const { preservedCount } = await saveWeeklyShifts(
        activeUser.organizationId,
        activeUser.id,
        shiftsToInsert,
        rangeStartIso,
        rangeEndIso,
        affectedEmployeeIds,
      );

      setToast(
        preservedCount > 0
          ? `Đã lưu lịch (${preservedCount} ca đã chấm công được giữ nguyên)`
          : `Đã lưu ${shiftsToInsert.length} ca làm việc vào Supabase`,
      );
      await refreshScheduleAndSwaps();
      if (isManager) {
        const period = await refreshPayrollPeriod();
        setCurrentPeriod(period);
        setPayrollLocked(period?.status === 'locked' || period?.status === 'paid');
        if (period) setPayrollLines(await fetchPayrollLines(period.id));
      }
    } catch (err: unknown) {
      console.error('Failed to save shifts:', err);
      const msg = err instanceof Error ? err.message : 'Lỗi khi lưu ca';
      setToast('Lỗi lưu lịch: ' + msg);
    }
  };

  const handleLockPayroll = async () => {
    if (!activeUser?.organizationId) return;
    try {
      const period = await fetchCurrentPayrollPeriod(activeUser.organizationId);
      if (!period) throw new Error('Chưa có kỳ lương để khóa');
      const locked = await lockPayroll(period.id);
      if (locked) setCurrentPeriod(locked);
      setPayrollLines(await fetchPayrollLines(period.id));
      setPayrollLocked(true);
      setToast('Đã khóa snapshot bảng lương tháng này vào Supabase');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi khóa bảng lương';
      setToast('Lỗi khóa bảng lương: ' + msg);
    }
  };

  const handleUpsertDayMultipliers = async (input: {
    dates: string[];
    multiplier: number;
    label?: string;
    note?: string;
  }) => {
    if (!activeUser?.organizationId) return;
    try {
      await upsertDayMultipliers(input);
      const [dmList, dmHistories] = await Promise.all([
        fetchDayMultipliers(activeUser.organizationId),
        fetchDayMultiplierHistories(activeUser.organizationId),
      ]);
      setDayMultipliers(dmList);
      setDayMultiplierHistories(dmHistories);
      const period = await refreshPayrollPeriod();
      setCurrentPeriod(period);
      setPayrollLocked(period?.status === 'locked' || period?.status === 'paid');
      if (period) setPayrollLines(await fetchPayrollLines(period.id));
      setToast(
        `Đã lưu hệ số ${formatMultiplierVi(input.multiplier)} cho ${input.dates.length} ngày và cập nhật kỳ lương mở.`,
      );
    } catch (err: unknown) {
      const msg = formatBusinessError(err, 'Không thể lưu hệ số nhân lương theo ngày');
      setToast('Lỗi cài đặt hệ số: ' + msg);
      throw err;
    }
  };

  const handleRemoveDayMultiplier = async (input: { workDate: string; note?: string }) => {
    if (!activeUser?.organizationId) return;
    try {
      await removeDayMultiplier(input);
      const [dmList, dmHistories] = await Promise.all([
        fetchDayMultipliers(activeUser.organizationId),
        fetchDayMultiplierHistories(activeUser.organizationId),
      ]);
      setDayMultipliers(dmList);
      setDayMultiplierHistories(dmHistories);
      const period = await refreshPayrollPeriod();
      setCurrentPeriod(period);
      setPayrollLocked(period?.status === 'locked' || period?.status === 'paid');
      if (period) setPayrollLines(await fetchPayrollLines(period.id));
      setToast(`Đã đưa ngày ${input.workDate} về mức chuẩn 1×.`);
    } catch (err: unknown) {
      const msg = formatBusinessError(err, 'Không thể xóa hệ số ngày');
      setToast('Lỗi cập nhật hệ số: ' + msg);
      throw err;
    }
  };

  const handleUpdateShopSettings = async (newSettings: ShopSettingsConfig) => {
    setShopSettings(newSettings);
    if (!activeUser?.organizationId) return;
    try {
      await updateShopSettings(activeUser.organizationId, {
        grace_minutes: newSettings.graceMinutes,
        require_geofence: newSettings.requireGeofence,
        require_ot_approval: newSettings.requireOtApproval,
        hold_incomplete_attendance: newSettings.holdIncomplete,
        standard_monthly_days: newSettings.standardMonthlyDays,
        standard_daily_hours: newSettings.standardDailyHours,
        rounding_minutes: newSettings.roundingMinutes,
        max_gps_accuracy_meters: newSettings.maxGpsAccuracy,
      });
      const loc = await fetchShopLocation();
      if (loc) {
        await updateShopLocation(loc.id, {
          name: newSettings.storeName,
          latitude: newSettings.lat,
          longitude: newSettings.lng,
          radius_meters: newSettings.radius,
        });
      }
      setToast('Đã cập nhật cấu hình cửa hàng & quy tắc vào Supabase');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi cập nhật cấu hình';
      setToast('Lỗi cấu hình: ' + msg);
    }
  };

  const handleSaveStaffEdit = async (staffToSave: UserProfile) => {
    if (!activeUser?.organizationId) return;
    try {
      await updateStaffProfile(staffToSave.id, {
        full_name: staffToSave.name,
        role: staffToSave.role,
        payroll_type: staffToSave.payrollType,
        hourly_rate: staffToSave.hourlyRate,
        monthly_salary: staffToSave.monthlySalary,
        effective_date: staffToSave.effectiveDate,
      });
      setStaffList((prev) =>
        prev.map((s) => (s.id === staffToSave.id ? staffToSave : s)),
      );
      setToast(`Đã cập nhật hồ sơ lương của ${staffToSave.name}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi cập nhật hồ sơ';
      setToast('Lỗi cập nhật: ' + msg);
    }
  };

  const reloadStaffList = async () => {
    const allProfs = await fetchStaffProfiles();
    setStaffList(allProfs.map((p) => mapDbProfileToUser(p, shopSettings.storeName)));
  };

  const handleAddNewStaff = async (newMember: UserProfile) => {
    try {
      const result = await provisionStaff({
        employeeCode: newMember.employeeCode,
        fullName: newMember.name,
        role: newMember.role === 'owner' ? 'admin' : newMember.role,
        payrollType: newMember.payrollType,
        hourlyRate: newMember.hourlyRate,
        monthlySalary: newMember.monthlySalary,
        effectiveDate: newMember.effectiveDate,
        phone: newMember.phone,
        authMode: 'google_activation',
        approvedManagerEmail: newMember.approvedManagerEmail ?? undefined,
      });
      const mapped = mapDbProfileToUser(result.profile, shopSettings.storeName);
      setStaffList((prev) => [...prev, mapped]);
      if (result.temporaryPassword) {
        const credential = `${result.employeeCode} / ${result.temporaryPassword}`;
        if (navigator.clipboard) {
          await navigator.clipboard.writeText(credential).catch(() => undefined);
        }
        setToast(`Đã tạo ${result.employeeCode}. User/pass tạm đã được copy.`);
      } else {
        setToast(
          `Đã tạo hồ sơ ${result.employeeCode} (không mật khẩu). Vào mục Liên kết Google để tạo link kích hoạt gửi riêng.`,
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi thêm nhân viên';
      setToast('Lỗi tạo tài khoản: ' + msg);
    }
  };

  const handleSignOut = async () => {
    await signOut();
    setActiveUser(null);
    setCurrentUserProfile(null);
    setTab('overview');
    setToast('Đã đăng xuất an toàn');
  };

  const navigationTabs: [Tab, string, typeof LayoutDashboard, boolean][] =
    useMemo(() => {
      const isManager =
        activeUser?.role === 'owner' || activeUser?.role === 'admin';
      return [
        ['overview', 'Tổng quan', LayoutDashboard, isManager],
        ['schedule', 'Lịch làm', CalendarDays, true],
        ['approvals', 'Duyệt đơn', ShieldCheck, isManager],
        ['payroll', 'Bảng lương', CircleDollarSign, true],
        ['checkin', 'Chấm công GPS', MapPin, true],
        ['settings', 'Cài đặt', Settings2, isManager],
        ['profile', 'Hồ sơ', UserCircle2, true],
      ];
    }, [activeUser?.role]);

  const visibleTabs = navigationTabs.filter((t) => t[3]);
  const currentTitle = useMemo(() => {
    const found = navigationTabs.find((t) => t[0] === tab);
    return found ? found[1] : 'MEEHOA TIME';
  }, [navigationTabs, tab]);

  const todayLabel = useMemo(() => {
    const now = new Date();
    const daysVi = [
      'Chủ Nhật',
      'Thứ Hai',
      'Thứ Ba',
      'Thứ Tư',
      'Thứ Năm',
      'Thứ Sáu',
      'Thứ Bảy',
    ];
    const dName = daysVi[now.getDay()];
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    return `${dName}, ${dd}/${mm}/${yyyy}`;
  }, []);

  // Show spinner while checking auth
  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#fffaf5] flex flex-col justify-center items-center">
        <div className="size-10 border-4 border-[#176448]/20 border-t-[#176448] rounded-full animate-spin" />
        <p className="mt-4 text-xs font-semibold text-emerald-900 tracking-wider">
          ĐANG TẢI MEEHOA TIME...
        </p>
      </div>
    );
  }

  // If not logged in, enforce login screen
  if (!activeUser) {
    return (
      <LoginScreen
        storeName={shopSettings.storeName}
        externalError={portalError}
        onLoginSuccess={(user) => {
          setPortalError(null);
          loadedUserIdRef.current = user.id;
          setTab(user.role === 'owner' || user.role === 'admin' ? 'overview' : 'checkin');
          setActiveUser(user);
          setCurrentUserProfile(user);
          void checkAuthAndLoad();
        }}
      />
    );
  }

  const isManager =
    activeUser.role === 'owner' || activeUser.role === 'admin';

  return (
    <main className="min-h-screen bg-background pb-28 text-foreground sm:pb-12">
      <header className="sticky top-0 z-30 border-b bg-background/90 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              onClick={() =>
                setTab(activeUser.role === 'employee' ? 'checkin' : 'overview')
              }
              className="flex items-center gap-3 text-left focus:outline-none"
              aria-label="Về trang chủ"
            >
              <div className="grid size-9 place-items-center rounded-xl bg-primary text-sm font-bold text-primary-foreground shadow-sm">
                M
              </div>
              <div>
                <p className="text-sm font-bold tracking-tight">MEEHOA TIME</p>
                <p className="text-[11px] text-muted-foreground">
                  {shopSettings.storeName}
                </p>
              </div>
            </button>
          </div>

          <nav className="hidden items-center gap-1 md:flex">
            {visibleTabs.map(([id, label, Icon]) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                  tab === id
                    ? 'bg-secondary text-primary'
                    : 'text-muted-foreground hover:bg-muted'
                }`}
              >
                <Icon className="size-4" />
                {label}
                {id === 'approvals' && pendingApprovalsCount > 0 && (
                  <span className="grid size-5 place-items-center rounded-full bg-amber-500 text-[10px] font-bold text-white">
                    {pendingApprovalsCount}
                  </span>
                )}
                {id === 'schedule' && incomingSwapCount > 0 && (
                  <span className="grid size-5 place-items-center rounded-full bg-emerald-600 text-[10px] font-bold text-white">
                    {incomingSwapCount}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                if (currentUserProfile?.role === 'owner' || currentUserProfile?.role === 'admin') {
                  setAuthModalOpen(true);
                }
              }}
              className="flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-xs font-bold shadow-xs hover:border-primary transition"
              aria-label="Tài khoản đăng nhập"
            >
              <span className="grid size-6 place-items-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">
                {activeUser.initials}
              </span>
              <span className="max-w-[120px] truncate sm:max-w-[180px]">
                {activeUser.name}
              </span>
              <span
                className={`rounded-md px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                  activeUser.role === 'owner'
                    ? 'bg-purple-100 text-purple-700'
                    : activeUser.role === 'admin'
                      ? 'bg-blue-100 text-blue-700'
                      : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                {activeUser.role}
              </span>
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="eyebrow">Hôm nay · {todayLabel}</p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
              {currentTitle}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-xs font-semibold shadow-xs">
              <span
                className={`size-2 rounded-full animate-pulse ${
                  isMockAcceptanceEnabled() ? 'bg-amber-500' : 'bg-emerald-500'
                }`}
              />
              <span>
                {isMockAcceptanceEnabled()
                  ? 'Thử nghiệm dữ liệu giả (Mock)'
                  : 'Supabase Cloud (Singapore)'}
              </span>
            </div>
          </div>
        </div>

        {tab === 'overview' && (
          <OverviewTab
            fund={confirmedFund}
            pending={pendingAmount}
            pendingCount={pendingApprovalsCount}
            staff={staffList}
            grid={scheduleGrid}
            storeName={shopSettings.storeName}
            onNavigate={setTab}
          />
        )}

        {tab === 'schedule' && (
          <ScheduleTab
            weekDays={weekDays}
            currentOffset={currentWeekOffset}
            onChangeOffset={setCurrentWeekOffset}
            grid={scheduleGrid}
            setGrid={setScheduleGrid}
            staff={staffList}
            isManager={isManager}
            activeUser={activeUser}
            swappableShifts={swappableShifts}
            shiftSwaps={shiftSwaps}
            dayMultipliers={dayMultipliers}
            onRequestSwap={handleRequestShiftSwap}
            onRespondSwap={handleRespondShiftSwap}
            onCancelSwap={handleCancelShiftSwap}
            onSaved={handleSaveSchedule}
          />
        )}

        {tab === 'approvals' && (
          <ApprovalsTab items={approvals} onDecide={handleDecideApproval} />
        )}

        {tab === 'payroll' && (
          <PayrollTab
            staff={staffList}
            lines={visiblePayrollLines}
            period={currentPeriod}
            isLocked={payrollLocked}
            onLock={handleLockPayroll}
            isManager={isManager}
            activeUser={activeUser}
          />
        )}

        {tab === 'checkin' && (
          <CheckinTab
            activeUser={activeUser}
            shopSettings={shopSettings}
            onPunchRecorded={async (ev) => {
              setToast(
                ev === 'check_in'
                  ? 'Check-in GPS đã xác nhận trên máy chủ.'
                  : 'Check-out GPS đã xác nhận trên máy chủ.',
              );
              if (activeUser.organizationId) {
                if (isManager) {
                  setApprovals(await fetchPendingApprovals(activeUser.organizationId));
                  const period = await refreshPayrollPeriod();
                  setCurrentPeriod(period);
                  if (period) setPayrollLines(await fetchPayrollLines(period.id));
                } else {
                  const period = await fetchCurrentPayrollPeriod(activeUser.organizationId);
                  setCurrentPeriod(period);
                  if (period) setPayrollLines(await fetchPayrollLines(period.id));
                }
              }
            }}
            onExceptionSubmitted={async () => {
              setToast('Đã gửi giải trình cho quản lý duyệt (giờ chấm gốc giữ nguyên)');
              if (isManager && activeUser.organizationId) {
                setApprovals(await fetchPendingApprovals(activeUser.organizationId));
              }
            }}
          />
        )}

        {tab === 'settings' && (
          <SettingsTab
            activeUser={activeUser}
            settings={shopSettings}
            onUpdateSettings={handleUpdateShopSettings}
            staff={staffList}
            onUpdateStaff={setStaffList}
            onReloadStaff={reloadStaffList}
            onSaveStaffEdit={handleSaveStaffEdit}
            onAddNewStaff={handleAddNewStaff}
            wageHistories={wageHistories}
            onAddWageHistory={(wh) => setWageHistories((prev) => [wh, ...prev])}
            dayMultipliers={dayMultipliers}
            dayMultiplierHistories={dayMultiplierHistories}
            onSaveDayMultipliers={handleUpsertDayMultipliers}
            onRemoveDayMultiplier={handleRemoveDayMultiplier}
            onSaved={(msg) => setToast(msg)}
          />
        )}

        {tab === 'profile' && (
          <ProfileTab
            user={activeUser}
            onSignOut={handleSignOut}
            onSwitchAccount={() => {
              if (currentUserProfile?.role === 'owner' || currentUserProfile?.role === 'admin') {
                setAuthModalOpen(true);
              } else {
                setToast('Bạn đang đăng nhập tài khoản nhân viên');
              }
            }}
          />
        )}
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 backdrop-blur-xl md:hidden">
        <div className="mx-auto grid max-w-lg grid-flow-col auto-cols-fr px-1 py-1.5">
          {visibleTabs.map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex flex-col items-center gap-1 rounded-xl py-1.5 text-[9px] font-semibold transition ${
                tab === id ? 'text-primary font-bold' : 'text-muted-foreground'
              }`}
            >
              <div className="relative">
                <Icon className="size-4" />
                {id === 'approvals' && pendingApprovalsCount > 0 && (
                  <span className="absolute -right-2 -top-1 grid size-3.5 place-items-center rounded-full bg-amber-500 text-[8px] font-bold text-white">
                    {pendingApprovalsCount}
                  </span>
                )}
                {id === 'schedule' && incomingSwapCount > 0 && (
                  <span className="absolute -right-2 -top-1 grid size-3.5 place-items-center rounded-full bg-emerald-600 text-[8px] font-bold text-white">
                    {incomingSwapCount}
                  </span>
                )}
              </div>
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>
      </nav>

      {toast && (
        <output className="fixed bottom-20 left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-2xl bg-[#17231d] px-4 py-2.5 text-center text-xs font-semibold text-white shadow-xl sm:bottom-8 sm:rounded-full sm:whitespace-nowrap">
          <CheckCircle2 className="size-4 shrink-0 text-emerald-400" />
          <span>{toast}</span>
        </output>
      )}

      {authModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4 backdrop-blur-xs">
          <button
            type="button"
            aria-label="Đóng nền"
            onClick={() => setAuthModalOpen(false)}
            className="fixed inset-0 -z-10 h-full w-full cursor-default border-0 bg-transparent p-0"
          />
          <section
            aria-label="Chuyển góc nhìn nhân sự"
            className="w-full max-w-md rounded-t-[28px] bg-card p-6 shadow-2xl sm:rounded-[28px]"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="eyebrow">Quản lý góc nhìn</p>
                <h2 className="mt-1 text-xl font-bold">
                  Chọn nhân sự cần xem
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                aria-label="Đóng cửa sổ"
                className="grid size-9 place-items-center rounded-full bg-muted hover:bg-muted/80 transition"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="mt-4">
              <p className="text-xs font-semibold text-muted-foreground mb-2">
                Danh sách nhân sự cửa hàng ({staffList.length}):
              </p>
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {staffList.map((user) => (
                  <button
                    key={user.id}
                    type="button"
                    onClick={() => handleSelectRole(user)}
                    className={`flex w-full items-center justify-between rounded-xl border p-3 text-left transition hover:border-primary ${
                      activeUser.id === user.id
                        ? 'border-primary bg-secondary/60 text-primary'
                        : 'bg-background'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="grid size-8 place-items-center rounded-full bg-secondary text-xs font-bold text-primary">
                        {user.initials}
                      </span>
                      <div>
                        <p className="text-sm font-bold text-foreground">
                          {user.name}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {user.employeeCode} · {user.payrollType === 'hourly' ? 'Lương giờ' : 'Lương tháng'}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                        user.role === 'owner'
                          ? 'bg-purple-100 text-purple-700'
                          : user.role === 'admin'
                            ? 'bg-blue-100 text-blue-700'
                            : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {user.role}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}

function OverviewTab({
  fund,
  pending,
  pendingCount,
  staff: _staff,
  grid,
  storeName,
  onNavigate,
}: {
  fund: number;
  pending: number;
  pendingCount: number;
  staff: UserProfile[];
  grid: Record<string, string[]>;
  storeName: string;
  onNavigate: (t: Tab) => void;
}) {
  const totalShiftsThisWeek = Object.values(grid).flat().filter((s) => s && s !== 'OFF').length;

  // Tính số ca làm việc hôm nay (Thứ 2 = 0, ..., CN = 6)
  const todayDay = new Date().getDay();
  const todayIndex = todayDay === 0 ? 6 : todayDay - 1;
  const now = new Date();
  const currentMin = now.getHours() * 60 + now.getMinutes();

  let activeWorkingCount = 0;
  const todayShiftsList: { name: string; shift: string; location: string }[] = [];

  for (const [name, shifts] of Object.entries(grid)) {
    const todayShift = shifts[todayIndex];
    if (todayShift && todayShift !== 'OFF') {
      todayShiftsList.push({
        name,
        shift: todayShift,
        location: storeName,
      });
      const parts = todayShift.split('–');
      if (parts.length === 2) {
        const [sH, sM] = parts[0].split(':').map(Number);
        const [eH, eM] = parts[1].split(':').map(Number);
        const startMin = sH * 60 + (sM || 0);
        const endMin = eH * 60 + (eM || 0);
        const isOvernight = endMin <= startMin;
        if (isOvernight ? currentMin >= startMin || currentMin <= endMin : currentMin >= startMin && currentMin <= endMin) {
          activeWorkingCount++;
        }
      }
    }
  }
  return (
    <>
      <section className="payroll-card overflow-hidden rounded-[28px] p-6 text-white shadow-xl shadow-emerald-950/15 sm:p-8">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[.15em] text-emerald-100/75">
              Quỹ lương vận hành · Tháng hiện tại
            </p>
            <p className="mt-3 text-3xl font-bold tracking-[-.05em] sm:text-5xl">
              {formatMoney(fund)}
            </p>
            <p className="mt-2 text-xs sm:text-sm text-emerald-50/80">
              Đã xác nhận theo Payable thực tế và đơn giá hiệu lực
            </p>
          </div>
          <div className="grid size-12 place-items-center rounded-2xl bg-white/12 backdrop-blur-xs">
            <Sparkles className="size-6 text-emerald-200" />
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3 border-t border-white/15 pt-5">
          <div>
            <p className="text-xs text-emerald-100/70">
              Đang chờ giải trình / OT
            </p>
            <p className="mt-1 text-base font-bold sm:text-lg">
              {formatMoney(pending)}
            </p>
          </div>
          <div>
            <p className="text-xs text-emerald-100/70">
              Dự kiến ngân sách tháng
            </p>
            <p className="mt-1 text-base font-bold sm:text-lg">
              {formatMoney(fund + pending)}
            </p>
          </div>
        </div>
      </section>

      <section className="mt-4 grid grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => onNavigate('schedule')}
          className="rounded-2xl border bg-card p-4 text-left shadow-2xs hover:border-primary transition"
          aria-label="Xem ca có lịch"
        >
          <p className="text-2xl font-bold text-foreground">{totalShiftsThisWeek}</p>
          <p className="mt-1 text-xs text-muted-foreground">Có lịch tuần này</p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('checkin')}
          className="rounded-2xl border bg-card p-4 text-left shadow-2xs hover:border-primary transition"
          aria-label="Xem nhân sự đang làm"
        >
          <p className="text-2xl font-bold text-emerald-600">{activeWorkingCount}</p>
          <p className="mt-1 text-xs text-muted-foreground">Đang trong ca</p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('approvals')}
          className="rounded-2xl border bg-card p-4 text-left shadow-2xs hover:border-amber-500 transition"
          aria-label="Xem mục cần chú ý"
        >
          <p className="text-2xl font-bold text-amber-600">{pendingCount}</p>
          <p className="mt-1 text-xs text-muted-foreground">Cần duyệt gấp</p>
        </button>
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <p className="eyebrow">Trực tiếp hôm nay</p>
            <h2 className="mt-1 text-lg font-bold tracking-tight">
              Ca làm việc tại shop
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('schedule')}
            className="text-xs font-semibold text-primary hover:underline"
          >
            Xem bảng xếp lịch
          </button>
        </div>

        {todayShiftsList.length === 0 ? (
          <div className="rounded-[24px] border bg-card p-8 text-center text-muted-foreground shadow-2xs">
            <CalendarDays className="size-8 mx-auto mb-2 text-muted-foreground/50" />
            <p className="font-semibold text-sm text-foreground">Hôm nay chưa có ca làm việc nào được xếp</p>
            <p className="text-xs mt-1">Quản lý có thể vào mục &quot;Xếp lịch&quot; để phân công ca cho nhân viên.</p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-[24px] border bg-card shadow-2xs">
            {todayShiftsList.map((item, i) => (
              <div
                key={item.name}
                className={`flex items-center gap-3 p-4 sm:px-5 ${i ? 'border-t' : ''}`}
              >
                <div className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary text-xs font-bold text-primary">
                  {item.name.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="font-bold text-sm">{item.name}</p>
                    <span className="rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-bold">
                      {item.shift}
                    </span>
                  </div>
                  <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Clock3 className="size-3" />
                    {item.shift} · {item.location}
                  </p>
                </div>
                <MapPin className="size-4 text-emerald-600 shrink-0" />
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function SwapComparisonBox({
  before,
  after,
  dayMultiplierMap,
}: {
  before: ShiftSwapRequestData['before_schedule'];
  after: ShiftSwapRequestData['after_schedule'];
  dayMultiplierMap?: Map<string, DbDayMultiplier>;
}) {
  const columns = [
    { title: 'Lịch TRƯỚC khi đổi', side: before, accent: 'bg-muted/50 border-border' },
    {
      title: 'Lịch SAU khi đổi (nếu đồng ý)',
      side: after,
      accent: 'bg-emerald-50/70 border-emerald-200',
    },
  ];
  return (
    <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
      {columns.map((col) => {
        const reqSplit = dayMultiplierMap
          ? buildShiftDaySplitNote(
              col.side.requester.starts_at,
              col.side.requester.ends_at,
              dayMultiplierMap,
            )
          : null;
        const tgtSplit = dayMultiplierMap
          ? buildShiftDaySplitNote(
              col.side.target.starts_at,
              col.side.target.ends_at,
              dayMultiplierMap,
            )
          : null;
        return (
          <div key={col.title} className={`rounded-2xl border p-3 text-xs ${col.accent}`}>
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              {col.title}
            </p>
            <div className="mt-2 space-y-1.5">
              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-1">
                  <span className="font-bold text-foreground">
                    {col.side.requester.full_name}
                    {col.side.requester.employee_code
                      ? ` (${col.side.requester.employee_code})`
                      : ''}
                  </span>
                  <span className="font-semibold text-primary">
                    {formatShiftSlotVn(col.side.requester.starts_at, col.side.requester.ends_at)}
                  </span>
                </div>
                {reqSplit && (
                  <p
                    className={`mt-0.5 inline-block rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${
                      reqSplit.hasMultiplier
                        ? 'border-amber-200 bg-amber-100 text-amber-900'
                        : 'border-slate-200 bg-slate-100 text-slate-700'
                    }`}
                  >
                    {reqSplit.text}
                  </p>
                )}
              </div>
              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-1">
                  <span className="font-bold text-foreground">
                    {col.side.target.full_name}
                    {col.side.target.employee_code ? ` (${col.side.target.employee_code})` : ''}
                  </span>
                  <span className="font-semibold text-primary">
                    {formatShiftSlotVn(col.side.target.starts_at, col.side.target.ends_at)}
                  </span>
                </div>
                {tgtSplit && (
                  <p
                    className={`mt-0.5 inline-block rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${
                      tgtSplit.hasMultiplier
                        ? 'border-amber-200 bg-amber-100 text-amber-900'
                        : 'border-slate-200 bg-slate-100 text-slate-700'
                    }`}
                  >
                    {tgtSplit.text}
                  </p>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ScheduleTab({
  weekDays,
  currentOffset,
  onChangeOffset,
  grid,
  setGrid,
  staff: _staff,
  isManager,
  activeUser,
  swappableShifts,
  shiftSwaps,
  dayMultipliers,
  onRequestSwap,
  onRespondSwap,
  onCancelSwap,
  onSaved,
}: {
  weekDays: ReturnType<typeof getWeekDays>;
  currentOffset: number;
  onChangeOffset: (offset: number) => void;
  grid: Record<string, string[]>;
  setGrid: React.Dispatch<React.SetStateAction<Record<string, string[]>>>;
  staff: UserProfile[];
  isManager: boolean;
  activeUser: UserProfile;
  swappableShifts: SwappableShiftItem[];
  shiftSwaps: ShiftSwapRequestData[];
  dayMultipliers: DbDayMultiplier[];
  onRequestSwap: (input: {
    requesterShiftId: string;
    targetShiftId: string;
    note?: string;
  }) => Promise<void>;
  onRespondSwap: (input: {
    swapId: string;
    decision: 'accepted' | 'rejected';
    note?: string;
  }) => Promise<void>;
  onCancelSwap: (input: { swapId: string; note?: string }) => Promise<void>;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState<{
    name: string;
    dayIndex: number;
  } | null>(null);
  const [draftShift, setDraftShift] = useState('');
  const [importCsvModal, setImportCsvModal] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [swapModalOpen, setSwapModalOpen] = useState(false);
  const [selectedMyShiftId, setSelectedMyShiftId] = useState('');
  const [selectedPeerShiftId, setSelectedPeerShiftId] = useState('');
  const [swapNote, setSwapNote] = useState('');
  const [swapSubmitting, setSwapSubmitting] = useState(false);
  const [swapError, setSwapError] = useState('');
  const [busySwapId, setBusySwapId] = useState<string | null>(null);

  const dayMultiplierMap = useMemo(() => {
    const map = new Map<string, DbDayMultiplier>();
    for (const dm of dayMultipliers) {
      if (dm.active !== false && Number(dm.multiplier) !== 1) {
        map.set(dm.work_date, dm);
      }
    }
    return map;
  }, [dayMultipliers]);

  const mySwappableShifts = useMemo(
    () => swappableShifts.filter((s) => s.employee_id === activeUser.id),
    [swappableShifts, activeUser.id],
  );
  const peerSwappableShifts = useMemo(
    () => swappableShifts.filter((s) => s.employee_id !== activeUser.id),
    [swappableShifts, activeUser.id],
  );
  const selectedMyShift = useMemo(
    () => mySwappableShifts.find((s) => s.shift_id === selectedMyShiftId) ?? null,
    [mySwappableShifts, selectedMyShiftId],
  );
  const selectedPeerShift = useMemo(
    () => peerSwappableShifts.find((s) => s.shift_id === selectedPeerShiftId) ?? null,
    [peerSwappableShifts, selectedPeerShiftId],
  );

  const incomingSwaps = useMemo(
    () =>
      shiftSwaps.filter(
        (s) => s.target_employee_id === activeUser.id && s.status === 'pending',
      ),
    [shiftSwaps, activeUser.id],
  );
  const outgoingSwaps = useMemo(
    () =>
      shiftSwaps.filter(
        (s) => s.requester_employee_id === activeUser.id && s.status === 'pending',
      ),
    [shiftSwaps, activeUser.id],
  );
  const historySwaps = useMemo(
    () => shiftSwaps.filter((s) => s.status !== 'pending'),
    [shiftSwaps],
  );

  const openSwapModal = () => {
    setSwapError('');
    setSwapNote('');
    setSelectedMyShiftId(mySwappableShifts[0]?.shift_id || '');
    setSelectedPeerShiftId(peerSwappableShifts[0]?.shift_id || '');
    setSwapModalOpen(true);
  };

  const handleSubmitSwap = async () => {
    if (!selectedMyShiftId || !selectedPeerShiftId) {
      setSwapError('Vui lòng chọn cả ca của bạn và ca của đồng nghiệp để hoán đổi.');
      return;
    }
    setSwapSubmitting(true);
    setSwapError('');
    try {
      await onRequestSwap({
        requesterShiftId: selectedMyShiftId,
        targetShiftId: selectedPeerShiftId,
        note: swapNote.trim() || undefined,
      });
      setSwapModalOpen(false);
    } catch (err: unknown) {
      setSwapError(formatBusinessError(err, 'Không thể gửi yêu cầu đổi ca'));
    } finally {
      setSwapSubmitting(false);
    }
  };

  const handleSwapDecision = async (swapId: string, decision: 'accepted' | 'rejected') => {
    setBusySwapId(swapId);
    try {
      await onRespondSwap({ swapId, decision });
    } catch {
      // Toast already surfaced by Home handler
    } finally {
      setBusySwapId(null);
    }
  };

  const handleSwapCancel = async (swapId: string) => {
    setBusySwapId(swapId);
    try {
      await onCancelSwap({ swapId });
    } catch {
      // Toast already surfaced by Home handler
    } finally {
      setBusySwapId(null);
    }
  };

  const resolveResponderLabel = (swap: ShiftSwapRequestData): string => {
    const req = swap.before_schedule.requester;
    const tgt = swap.before_schedule.target;
    if (swap.responded_by === tgt.employee_id) return `${tgt.full_name} (${tgt.employee_code})`;
    if (swap.responded_by === req.employee_id) return `${req.full_name} (${req.employee_code})`;
    return swap.status === 'cancelled' ? req.full_name : tgt.full_name;
  };

  const standardPresets = [
    { label: 'Sáng (08:00–12:00)', val: '08:00–12:00' },
    { label: 'Chiều (12:00–16:00)', val: '12:00–16:00' },
    { label: 'Tối (16:00–21:30)', val: '16:00–21:30' },
    { label: 'Hành chính (08:00–16:00)', val: '08:00–16:00' },
    { label: 'Ca đêm (22:00–02:00)', val: '22:00–02:00' },
    { label: 'OFF (Nghỉ)', val: 'OFF' },
  ];

  const openCell = (name: string, dayIndex: number) => {
    if (!isManager) return;
    setEditing({ name, dayIndex });
    setDraftShift(grid[name]?.[dayIndex] || 'OFF');
  };

  const applyCell = () => {
    if (!editing) return;
    setGrid((prev) => {
      const existing = prev[editing.name] || Array(7).fill('OFF');
      const updated = [...existing];
      updated[editing.dayIndex] = draftShift || 'OFF';
      return { ...prev, [editing.name]: updated };
    });
    setEditing(null);
  };

  const parseShiftHours = (shiftStr: string): number => {
    if (!shiftStr || shiftStr === 'OFF') return 0;
    const parts = shiftStr.split('–');
    if (parts.length !== 2) return 4;
    const [startH, startM] = parts[0].split(':').map(Number);
    const [endH, endM] = parts[1].split(':').map(Number);
    let diffMin = endH * 60 + (endM || 0) - (startH * 60 + (startM || 0));
    if (diffMin <= 0) diffMin += 24 * 60;
    return Math.max(0, Math.round((diffMin / 60) * 10) / 10);
  };

  const handleApplyCsv = () => {
    if (!csvText.trim()) return;
    const lines = csvText.trim().split('\n');
    const newGrid = { ...grid };
    for (const line of lines) {
      const parts = line.split(',').map((s) => s.trim());
      if (parts.length >= 8) {
        const name = parts[0];
        const shifts = parts.slice(1, 8);
        newGrid[name] = shifts;
      }
    }
    setGrid(newGrid);
    setImportCsvModal(false);
    onSaved();
  };

  return (
    <>
      <section className="mb-4 rounded-3xl border bg-card p-3 sm:p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onChangeOffset(currentOffset - 1)}
              aria-label="Tuần trước"
              className="grid size-10 place-items-center rounded-xl border bg-background hover:bg-muted transition"
            >
              <ChevronLeft className="size-4" />
            </button>
            <div className="min-w-[140px] text-center">
              <p className="text-sm font-bold">
                {weekDays[0].date} — {weekDays[6].date}
              </p>
              <p className="text-xs text-muted-foreground">
                {currentOffset === 0
                  ? 'Tuần này'
                  : currentOffset > 0
                    ? `+${currentOffset} tuần`
                    : `${currentOffset} tuần`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onChangeOffset(currentOffset + 1)}
              aria-label="Tuần sau"
              className="grid size-10 place-items-center rounded-xl border bg-background hover:bg-muted transition"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openSwapModal}
              className="flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-100 transition"
              aria-label="Mở hộp thoại đổi ca hai chiều"
            >
              <ArrowLeftRight className="size-3.5" />
              Đổi ca
              {incomingSwaps.length > 0 && (
                <span className="grid size-4 place-items-center rounded-full bg-emerald-600 text-[10px] text-white">
                  {incomingSwaps.length}
                </span>
              )}
            </button>

            {isManager && (
              <>
                <button
                  type="button"
                  onClick={() => setImportCsvModal(true)}
                  className="flex items-center gap-1.5 rounded-xl border bg-background px-3 py-2 text-xs font-bold hover:bg-muted transition"
                  aria-label="Nhập lịch từ file CSV"
                >
                  <FileSpreadsheet className="size-3.5" />
                  <span className="hidden sm:inline">Import CSV</span>
                </button>

                <button
                  type="button"
                  onClick={onSaved}
                  className="flex items-center gap-1.5 rounded-xl border bg-background px-3 py-2 text-xs font-bold hover:bg-muted transition"
                  aria-label="Sao chép tuần trước"
                >
                  <Copy className="size-3.5" />
                  <span className="hidden sm:inline">Sao chép tuần trước</span>
                </button>

                <button
                  type="button"
                  onClick={onSaved}
                  className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95 transition"
                  aria-label="Lưu bảng lịch"
                >
                  <Save className="size-3.5" />
                  Lưu lịch
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      <section className="overflow-x-auto rounded-[24px] border bg-card shadow-2xs">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr>
              <th className="sticky left-0 z-20 w-44 border-b border-r bg-[#f4f7f4] px-4 py-3 text-left text-xs font-bold text-muted-foreground">
                NHÂN VIÊN
              </th>
              {weekDays.map((day) => {
                const dm = dayMultiplierMap.get(day.iso);
                return (
                  <th
                    key={day.iso}
                    className={`min-w-[120px] border-b border-r px-2 py-3 text-center last:border-r-0 ${
                      day.today
                        ? 'bg-emerald-50 text-emerald-900'
                        : dm
                          ? 'bg-amber-50/70 text-amber-950'
                          : 'bg-[#f4f7f4]'
                    }`}
                  >
                    <span
                      className={`block text-xs font-bold ${day.today ? 'text-primary' : ''}`}
                    >
                      {day.short}
                    </span>
                    <span className="mt-0.5 block text-[11px] font-medium text-muted-foreground">
                      {day.date}
                    </span>
                    {dm && (
                      <span
                        title={dm.label || `Nhân lương ${formatMultiplierVi(dm.multiplier)}`}
                        className="mt-1 inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900"
                      >
                        {formatMultiplierVi(dm.multiplier)}
                        {dm.label ? ` · ${dm.label}` : ''}
                      </span>
                    )}
                  </th>
                );
              })}
              <th className="w-20 border-b bg-[#f4f7f4] px-3 py-3 text-center text-xs font-bold text-muted-foreground">
                TỔNG
              </th>
            </tr>
          </thead>
          <tbody>
            {Object.keys(grid).length === 0 ? (
              <tr>
                <td colSpan={9} className="py-12 text-center text-muted-foreground">
                  <p className="font-semibold text-sm">Chưa có lịch làm việc được xếp trong tuần này</p>
                  <p className="text-xs mt-1">Bấm &quot;Import CSV&quot; hoặc chọn ca để bắt đầu xếp lịch cho nhân viên.</p>
                </td>
              </tr>
            ) : (
              Object.entries(grid).map(([name, shifts], rowIndex) => {
              const totalHours = shifts.reduce(
                (sum, s) => sum + parseShiftHours(s),
                0,
              );
              return (
                <tr key={name} className="hover:bg-muted/20 transition">
                  <td
                    aria-label={name}
                    className="sticky left-0 z-10 border-b border-r bg-card px-4 py-3 text-left font-normal last:border-b-0"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-xs font-bold text-primary">
                        {name.slice(0, 2).toUpperCase()}
                      </span>
                      <div>
                        <span className="block font-bold text-sm text-foreground">
                          {name}
                        </span>
                        <span className="block text-[11px] text-muted-foreground">
                          {rowIndex === 0 ? 'Part-time' : 'Toàn thời gian'}
                        </span>
                      </div>
                    </div>
                  </td>

                  {shifts.map((shift, dayIndex) => {
                    const isToday = weekDays[dayIndex]?.today;
                    const isOff = shift === 'OFF';
                    const cellBounds = parseGridCellBounds(weekDays[dayIndex].iso, shift);
                    const splitNote = cellBounds
                      ? buildShiftDaySplitNote(
                          cellBounds.startsAt,
                          cellBounds.endsAt,
                          dayMultiplierMap,
                        )
                      : null;
                    return (
                      <td
                        key={`${name}-${dayIndex}`}
                        className={`border-b border-r p-1.5 last:border-r-0 ${isToday ? 'bg-emerald-50/30' : ''}`}
                      >
                        <button
                          type="button"
                          onClick={() => openCell(name, dayIndex)}
                          disabled={!isManager}
                          aria-label={`Chỉnh sửa ca ${name} ngày ${weekDays[dayIndex].short}: ${shift}`}
                          className={`group min-h-14 w-full rounded-xl border p-1.5 text-center text-xs font-bold transition ${
                            isOff
                              ? 'border-transparent bg-muted/60 text-muted-foreground hover:border-border'
                              : splitNote?.hasMultiplier
                                ? 'border-amber-300 bg-amber-50/90 text-amber-950 hover:border-amber-500 hover:shadow-xs'
                                : 'border-emerald-100 bg-emerald-50 text-emerald-800 hover:border-primary hover:shadow-xs'
                          }`}
                        >
                          <span className="block">{shift}</span>
                          {splitNote && (
                            <span
                              className={`mt-1 inline-block rounded-md px-1.5 py-0.5 text-[10px] leading-tight font-bold ${
                                splitNote.hasMultiplier
                                  ? 'bg-amber-200/80 text-amber-950'
                                  : 'bg-white/80 text-emerald-900 border border-emerald-200/70'
                              }`}
                            >
                              {splitNote.text}
                            </span>
                          )}
                          {isManager && (
                            <span className="mt-1 hidden text-[10px] font-normal opacity-70 group-hover:block">
                              Chỉnh
                            </span>
                          )}
                        </button>
                      </td>
                    );
                  })}

                  <td className="border-b px-2 py-3 text-center font-bold text-xs text-primary">
                    {totalHours}h
                  </td>
                </tr>
              );
            }))}
          </tbody>
        </table>
      </section>

      <section
        aria-label="Đổi ca trực tiếp giữa 2 nhân viên"
        className="mt-5 rounded-[24px] border bg-card p-4 sm:p-6 shadow-2xs"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="eyebrow">Trong Lịch làm · Không qua quản lý</p>
            <h2 className="mt-1 text-lg font-bold">Đổi ca (hoán đổi 2 chiều)</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Hai nhân viên hoán đổi hai ca đã xếp cho nhau. Lịch chỉ thay đổi khi người được mời
              đồng ý; không hỗ trợ làm thay 1 chiều và đơn đổi ca không gửi sang màn hình Duyệt đơn.
            </p>
          </div>
          <button
            type="button"
            onClick={openSwapModal}
            className="flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95 transition"
          >
            <ArrowLeftRight className="size-3.5" />
            Gửi yêu cầu đổi ca
          </button>
        </div>

        {incomingSwaps.length === 0 && outgoingSwaps.length === 0 && historySwaps.length === 0 ? (
          <div className="mt-4 rounded-2xl border border-dashed bg-muted/30 p-4 text-xs text-muted-foreground">
            Chưa có yêu cầu đổi ca nào. Bấm &quot;Đổi ca&quot; để chọn 1 ca của bạn và 1 ca của đồng
            nghiệp muốn hoán đổi.
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            {incomingSwaps.length > 0 && (
              <div className="space-y-3">
                <p className="text-xs font-bold text-emerald-900">
                  Chờ bạn phản hồi ({incomingSwaps.length})
                </p>
                {incomingSwaps.map((swap) => (
                  <div
                    key={swap.id}
                    className="rounded-2xl border border-emerald-200 bg-emerald-50/30 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-bold text-foreground">
                        {swap.before_schedule.requester.full_name} mời bạn đổi ca
                      </p>
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold text-amber-800">
                        Chờ bạn đồng ý · Lịch giữ nguyên
                      </span>
                    </div>
                    {swap.note && (
                      <p className="mt-1.5 text-xs text-muted-foreground">
                        Lời nhắn: <span className="text-foreground">{swap.note}</span>
                      </p>
                    )}

                    <SwapComparisonBox before={swap.before_schedule} after={swap.after_schedule} dayMultiplierMap={dayMultiplierMap} />

                    <p className="mt-2.5 text-[11px] text-muted-foreground">
                      Khi bấm Đồng ý, hệ thống kiểm tra lại cả hai ca còn đúng người, chưa bắt đầu,
                      chưa chấm công và không trùng lịch (kể cả ca qua đêm).
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busySwapId === swap.id}
                        onClick={() => handleSwapDecision(swap.id, 'accepted')}
                        className="flex min-w-[140px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95 disabled:opacity-50 transition"
                      >
                        <Check className="size-4" />
                        Đồng ý đổi ca
                      </button>
                      <button
                        type="button"
                        disabled={busySwapId === swap.id}
                        onClick={() => handleSwapDecision(swap.id, 'rejected')}
                        className="flex min-w-[110px] flex-1 items-center justify-center gap-1.5 rounded-xl border bg-background px-4 py-2.5 text-xs font-bold hover:bg-muted disabled:opacity-50 transition"
                      >
                        <X className="size-4" />
                        Từ chối
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {outgoingSwaps.length > 0 && (
              <div className="space-y-3">
                <p className="text-xs font-bold text-foreground">
                  Bạn đã gửi ({outgoingSwaps.length})
                </p>
                {outgoingSwaps.map((swap) => (
                  <div key={swap.id} className="rounded-2xl border bg-background p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-bold text-foreground">
                        Đổi ca với {swap.before_schedule.target.full_name}
                      </p>
                      <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-800 border border-amber-200">
                        Đang chờ phản hồi · Lịch giữ nguyên
                      </span>
                    </div>
                    {swap.note && (
                      <p className="mt-1.5 text-xs text-muted-foreground">Lời nhắn: {swap.note}</p>
                    )}

                    <SwapComparisonBox before={swap.before_schedule} after={swap.after_schedule} dayMultiplierMap={dayMultiplierMap} />

                    <div className="mt-3 flex justify-end">
                      <button
                        type="button"
                        disabled={busySwapId === swap.id}
                        onClick={() => handleSwapCancel(swap.id)}
                        className="flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50 transition"
                      >
                        <X className="size-3.5" />
                        Hủy yêu cầu
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {historySwaps.length > 0 && (
              <div className="space-y-3">
                <p className="text-xs font-bold text-muted-foreground">
                  Lịch sử đổi ca ({historySwaps.length})
                </p>
                {historySwaps.slice(0, 6).map((swap) => (
                  <div key={swap.id} className="rounded-2xl border bg-muted/20 p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-bold text-foreground">
                        {swap.before_schedule.requester.full_name} ↔{' '}
                        {swap.before_schedule.target.full_name}
                      </p>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                          swap.status === 'accepted'
                            ? 'bg-emerald-100 text-emerald-800'
                            : swap.status === 'rejected'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {swap.status === 'accepted'
                          ? 'Đã đổi'
                          : swap.status === 'rejected'
                            ? 'Đã từ chối'
                            : 'Đã hủy'}
                      </span>
                    </div>
                    <SwapComparisonBox before={swap.before_schedule} after={swap.after_schedule} dayMultiplierMap={dayMultiplierMap} />
                    <p className="mt-2 text-[11px] text-muted-foreground">
                      {swap.status === 'accepted'
                        ? 'Người đồng ý'
                        : swap.status === 'rejected'
                          ? 'Người từ chối'
                          : 'Người hủy'}
                      : <span className="font-semibold text-foreground">{resolveResponderLabel(swap)}</span> ·{' '}
                      Thời điểm: {formatDateTimeVi(swap.executed_at ?? swap.responded_at)}
                      {swap.response_note ? ` · ${swap.response_note}` : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {swapModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4 backdrop-blur-xs">
          <button
            type="button"
            aria-label="Đóng nền"
            onClick={() => setSwapModalOpen(false)}
            className="fixed inset-0 -z-10 h-full w-full cursor-default border-0 bg-transparent p-0"
          />
          <section
            aria-label="Gửi yêu cầu đổi ca hai chiều"
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-[28px] bg-card p-5 sm:rounded-[28px] sm:p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="eyebrow">Hoán đổi ca trực tiếp</p>
                <h2 className="mt-1 text-xl font-bold">Đổi ca 2 chiều giữa 2 nhân viên</h2>
              </div>
              <button
                type="button"
                onClick={() => setSwapModalOpen(false)}
                aria-label="Đóng hộp thoại đổi ca"
                className="grid size-9 shrink-0 place-items-center rounded-full bg-muted hover:bg-muted/80"
              >
                <X className="size-4" />
              </button>
            </div>

            <p className="mt-2 text-xs text-muted-foreground">
              Chọn 1 ca sắp tới của bạn và 1 ca của đồng nghiệp. Không có làm thay 1 chiều và không
              cần quản lý duyệt; đơn không xuất hiện trên màn hình Duyệt đơn.
            </p>

            <div className="mt-4 space-y-3">
              <label className="block text-xs font-bold text-foreground">
                <span>1. Ca của bạn muốn đổi đi:</span>
                {mySwappableShifts.length === 0 ? (
                  <p className="mt-1.5 rounded-xl border border-dashed p-3 font-normal text-muted-foreground">
                    Bạn chưa có ca sắp tới nào đủ điều kiện đổi (chưa bắt đầu và chưa có lượt chấm).
                  </p>
                ) : (
                  <select
                    value={selectedMyShiftId}
                    onChange={(e) => setSelectedMyShiftId(e.target.value)}
                    className="mt-1.5 h-11 w-full rounded-xl border bg-background px-3 text-xs font-semibold outline-none focus:ring-2 focus:ring-primary/25"
                  >
                    {mySwappableShifts.map((s) => {
                      const split = buildShiftDaySplitNote(s.starts_at, s.ends_at, dayMultiplierMap);
                      return (
                        <option key={s.shift_id} value={s.shift_id}>
                          {formatShiftSlotVn(s.starts_at, s.ends_at)}
                          {split ? ` [${split.text}]` : ''}
                        </option>
                      );
                    })}
                  </select>
                )}
              </label>

              <label className="block text-xs font-bold text-foreground">
                <span>2. Ca của đồng nghiệp muốn đổi sang:</span>
                {peerSwappableShifts.length === 0 ? (
                  <p className="mt-1.5 rounded-xl border border-dashed p-3 font-normal text-muted-foreground">
                    Chưa có ca sắp tới nào của đồng nghiệp đủ điều kiện đổi.
                  </p>
                ) : (
                  <select
                    value={selectedPeerShiftId}
                    onChange={(e) => setSelectedPeerShiftId(e.target.value)}
                    className="mt-1.5 h-11 w-full rounded-xl border bg-background px-3 text-xs font-semibold outline-none focus:ring-2 focus:ring-primary/25"
                  >
                    {peerSwappableShifts.map((s) => {
                      const split = buildShiftDaySplitNote(s.starts_at, s.ends_at, dayMultiplierMap);
                      return (
                        <option key={s.shift_id} value={s.shift_id}>
                          {s.employee_name} ({s.employee_code}) · {formatShiftSlotVn(s.starts_at, s.ends_at)}
                          {split ? ` [${split.text}]` : ''}
                        </option>
                      );
                    })}
                  </select>
                )}
              </label>

              {selectedMyShift && selectedPeerShift && (
                <SwapComparisonBox
                  dayMultiplierMap={dayMultiplierMap}
                  before={{
                    requester: {
                      employee_id: activeUser.id,
                      employee_code: activeUser.employeeCode,
                      full_name: activeUser.name,
                      shift_id: selectedMyShift.shift_id,
                      starts_at: selectedMyShift.starts_at,
                      ends_at: selectedMyShift.ends_at,
                    },
                    target: {
                      employee_id: selectedPeerShift.employee_id,
                      employee_code: selectedPeerShift.employee_code,
                      full_name: selectedPeerShift.employee_name,
                      shift_id: selectedPeerShift.shift_id,
                      starts_at: selectedPeerShift.starts_at,
                      ends_at: selectedPeerShift.ends_at,
                    },
                  }}
                  after={{
                    requester: {
                      employee_id: activeUser.id,
                      employee_code: activeUser.employeeCode,
                      full_name: activeUser.name,
                      shift_id: selectedPeerShift.shift_id,
                      starts_at: selectedPeerShift.starts_at,
                      ends_at: selectedPeerShift.ends_at,
                    },
                    target: {
                      employee_id: selectedPeerShift.employee_id,
                      employee_code: selectedPeerShift.employee_code,
                      full_name: selectedPeerShift.employee_name,
                      shift_id: selectedMyShift.shift_id,
                      starts_at: selectedMyShift.starts_at,
                      ends_at: selectedMyShift.ends_at,
                    },
                  }}
                />
              )}

              <label className="block text-xs font-bold text-foreground">
                <span>Lời nhắn gửi đồng nghiệp (tùy chọn):</span>
                <input
                  type="text"
                  value={swapNote}
                  onChange={(e) => setSwapNote(e.target.value)}
                  placeholder="VD: Mình bận việc gia đình sáng T3, đổi sang chiều T3 giúp mình nhé"
                  className="mt-1.5 h-10 w-full rounded-xl border bg-background px-3 text-xs font-normal outline-none focus:ring-2 focus:ring-primary/25"
                />
              </label>

              {swapError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
                  {swapError}
                </div>
              )}
            </div>

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setSwapModalOpen(false)}
                className="rounded-xl border px-4 py-2.5 text-xs font-bold"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={
                  swapSubmitting || !selectedMyShift || !selectedPeerShift
                }
                onClick={() => void handleSubmitSwap()}
                className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground shadow-xs disabled:opacity-50"
              >
                <ArrowLeftRight className="size-3.5" />
                {swapSubmitting ? 'Đang gửi...' : 'Gửi yêu cầu đổi ca'}
              </button>
            </div>
          </section>
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4 backdrop-blur-xs">
          <button
            type="button"
            aria-label="Đóng nền"
            onClick={() => setEditing(null)}
            className="fixed inset-0 -z-10 h-full w-full cursor-default border-0 bg-transparent p-0"
          />
          <section
            aria-label="Chỉnh sửa ca làm việc"
            className="w-full max-w-md rounded-t-[28px] bg-card p-6 shadow-2xl sm:rounded-[28px]"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="eyebrow">Xếp ca làm việc</p>
                <h2 className="mt-1 text-xl font-bold">
                  {editing.name} · {weekDays[editing.dayIndex].short} (
                  {weekDays[editing.dayIndex].date})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                aria-label="Đóng bảng chỉnh ca"
                className="grid size-9 place-items-center rounded-full bg-muted hover:bg-muted/80"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="mt-4">
              <p className="text-xs font-semibold text-muted-foreground mb-2">
                Chọn ca mẫu nhanh:
              </p>
              <div className="grid grid-cols-2 gap-2">
                {standardPresets.map((p) => (
                  <button
                    key={p.val}
                    type="button"
                    onClick={() => setDraftShift(p.val)}
                    className={`rounded-xl border p-2.5 text-left text-xs font-bold transition ${
                      draftShift === p.val
                        ? 'border-primary bg-secondary text-primary'
                        : 'bg-background hover:border-border'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4">
              <label className="block text-xs font-bold text-muted-foreground">
                <span>Hoặc giờ tùy chỉnh (HH:mm–HH:mm):</span>
                <input
                  type="text"
                  value={draftShift}
                  onChange={(e) => setDraftShift(e.target.value)}
                  placeholder="Ví dụ: 09:30–17:30"
                  className="mt-1 h-11 w-full rounded-xl border bg-background px-3 text-sm font-bold outline-none focus:ring-2 focus:ring-primary/25"
                />
              </label>
            </div>

            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setDraftShift('OFF')}
                className="rounded-xl border px-4 py-2.5 text-xs font-bold hover:bg-muted transition"
              >
                Đặt OFF
              </button>
              <button
                type="button"
                onClick={applyCell}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95 transition"
              >
                <Check className="size-4" />
                Áp dụng ca
              </button>
            </div>
          </section>
        </div>
      )}

      {importCsvModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4 backdrop-blur-xs">
          <button
            type="button"
            aria-label="Đóng nền"
            onClick={() => setImportCsvModal(false)}
            className="fixed inset-0 -z-10 h-full w-full cursor-default border-0 bg-transparent p-0"
          />
          <section
            aria-label="Nhập lịch từ CSV"
            className="w-full max-w-lg rounded-t-[28px] bg-card p-6 shadow-2xl sm:rounded-[28px]"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="eyebrow">Dữ liệu hàng loạt</p>
                <h2 className="mt-1 text-xl font-bold">
                  Import lịch từ Google Sheet / CSV
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setImportCsvModal(false)}
                aria-label="Đóng cửa sổ"
                className="grid size-9 place-items-center rounded-full bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>

            <p className="mt-3 text-xs leading-5 text-muted-foreground">
              Dán các dòng từ bảng tính (định dạng: Tên, T2, T3, T4, T5, T6, T7,
              CN).
            </p>

            <label className="mt-3 block">
              <span className="sr-only">Nội dung CSV</span>
              <textarea
                rows={5}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder="Nga, 10:00–18:00, 10:00–18:00, OFF, 16:00–21:30, 10:00–18:00, OFF, OFF&#10;Tiên, 08:00–12:00, 12:00–16:00, 08:00–16:00, OFF, 08:00–12:00, 12:00–21:30, OFF"
                className="w-full rounded-xl border bg-background p-3 font-mono text-xs outline-none focus:ring-2 focus:ring-primary/25"
              />
            </label>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportCsvModal(false)}
                className="rounded-xl border px-4 py-2 text-xs font-bold"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleApplyCsv}
                className="rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground shadow-xs"
              >
                Cập nhật vào bảng
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function ApprovalsTab({
  items,
  onDecide,
}: {
  items: ApprovalItem[];
  onDecide: (
    id: string,
    approved: boolean,
    options?: ReviewApprovalOptions,
  ) => Promise<void> | void;
}) {
  const [subTab, setSubTab] = useState<'missing_punch' | 'overtime' | 'history'>('missing_punch');
  const [expandedMissingId, setExpandedMissingId] = useState<string | null>(null);
  const [minutesDraftById, setMinutesDraftById] = useState<Record<string, string>>({});
  const [noteDraftById, setNoteDraftById] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const missingPending = useMemo(
    () => items.filter((i) => i.status === 'pending' && i.category === 'missing_punch'),
    [items],
  );
  const overtimePending = useMemo(
    () => items.filter((i) => i.status === 'pending' && i.category === 'overtime'),
    [items],
  );
  const resolvedHistory = useMemo(
    () => items.filter((i) => i.status === 'approved' || i.status === 'rejected'),
    [items],
  );

  const totalPending = missingPending.length + overtimePending.length;
  const visibleItems =
    subTab === 'missing_punch'
      ? missingPending
      : subTab === 'overtime'
        ? overtimePending
        : resolvedHistory;

  const getMissingMinutesDraft = (item: ApprovalItem): string => {
    if (minutesDraftById[item.id] !== undefined) return minutesDraftById[item.id];
    // Never default to scheduled full shift when there is no employee explanation
    if (item.hasExplanation && item.proposedMinutes !== undefined) {
      return String(item.proposedMinutes);
    }
    return '';
  };

  const getOtMinutesDraft = (item: ApprovalItem): string => {
    if (minutesDraftById[item.id] !== undefined) return minutesDraftById[item.id];
    return String(item.proposedMinutes ?? 0);
  };

  const runDecision = async (
    item: ApprovalItem,
    approved: boolean,
    options?: ReviewApprovalOptions,
  ) => {
    setBusyId(item.id);
    try {
      await onDecide(item.id, approved, options);
      if (expandedMissingId === item.id) setExpandedMissingId(null);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="eyebrow">Hàng đợi kiểm duyệt</p>
          <h2 className="mt-1 text-lg font-bold">
            Thiếu lượt chấm & Yêu cầu tăng ca
          </h2>
        </div>
        <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-700 border border-amber-200">
          {totalPending} mục đang chờ
        </span>
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setSubTab('missing_punch')}
          className={`flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
            subTab === 'missing_punch'
              ? 'border-primary bg-secondary text-primary'
              : 'bg-card text-muted-foreground hover:bg-muted'
          }`}
        >
          <span>Thiếu lượt chấm</span>
          <span className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] text-white">
            {missingPending.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('overtime')}
          className={`flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
            subTab === 'overtime'
              ? 'border-primary bg-secondary text-primary'
              : 'bg-card text-muted-foreground hover:bg-muted'
          }`}
        >
          <span>Tăng ca</span>
          <span className="rounded-full bg-blue-600 px-1.5 py-0.5 text-[10px] text-white">
            {overtimePending.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('history')}
          className={`flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
            subTab === 'history'
              ? 'border-primary bg-secondary text-primary'
              : 'bg-card text-muted-foreground hover:bg-muted'
          }`}
        >
          <span>Lịch sử đã xử lý</span>
          <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-foreground">
            {resolvedHistory.length}
          </span>
        </button>
      </div>

      {visibleItems.length === 0 ? (
        <div className="rounded-3xl border bg-card p-10 text-center shadow-2xs">
          <CheckCircle2 className="mx-auto size-11 text-emerald-600" />
          <h3 className="mt-3 text-lg font-bold">
            {subTab === 'missing_punch'
              ? 'Không có mục Thiếu lượt chấm đang chờ'
              : subTab === 'overtime'
                ? 'Không có yêu cầu Tăng ca đang chờ'
                : 'Chưa có lịch sử xử lý'}
          </h3>
          <p className="mt-1.5 text-xs text-muted-foreground">
            Dữ liệu chấm công gốc luôn được giữ nguyên. Yêu cầu đổi ca của nhân viên được xử lý trực
            tiếp trong Lịch làm.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {visibleItems.map((item) => {
            const isExpanded = expandedMissingId === item.id;
            const rawMinDraft = getMissingMinutesDraft(item);
            const parsedMissingMins =
              rawMinDraft.trim() === '' ? NaN : Number(rawMinDraft);
            const validMissingMins =
              Number.isInteger(parsedMissingMins) &&
              parsedMissingMins >= 0 &&
              parsedMissingMins <= item.scheduledMinutes;

            const rawOtDraft = getOtMinutesDraft(item);
            const maxOtMins = item.proposedMinutes ?? 1440;
            const parsedOtMins =
              rawOtDraft.trim() === '' ? NaN : Number(rawOtDraft);
            const validOtMins =
              Number.isInteger(parsedOtMins) &&
              parsedOtMins >= 0 &&
              parsedOtMins <= maxOtMins;

            const noteDraft = noteDraftById[item.id] ?? '';

            return (
              <section
                key={item.id}
                className="rounded-3xl border bg-card p-4 sm:p-5 shadow-2xs"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                  <div
                    className={`grid size-10 shrink-0 place-items-center rounded-2xl ${
                      item.category === 'overtime'
                        ? 'bg-blue-100 text-blue-700'
                        : 'bg-amber-100 text-amber-700'
                    }`}
                  >
                    {item.category === 'overtime' ? (
                      <Clock3 className="size-5" />
                    ) : (
                      <AlertCircle className="size-5" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-foreground">
                        {item.employeeName} ({item.employeeCode}) · {item.typeLabel}
                      </h3>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                          item.sourceKind === 'auto_alert'
                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                            : item.sourceKind === 'employee_explanation'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-blue-200 bg-blue-50 text-blue-800'
                        }`}
                      >
                        {item.sourceLabel}
                      </span>
                      {item.status !== 'pending' && (
                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                            item.status === 'approved'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {item.status === 'approved' ? 'Đã xác nhận / duyệt' : 'Đã từ chối'}
                        </span>
                      )}
                    </div>

                    <div className="mt-3 grid gap-2 rounded-2xl border bg-muted/35 p-3.5 text-xs sm:grid-cols-2">
                      <div>
                        <span className="font-semibold text-muted-foreground">Ngày làm: </span>
                        <span className="font-bold text-foreground">{item.dateStr}</span>
                      </div>
                      <div>
                        <span className="font-semibold text-muted-foreground">Ca theo lịch: </span>
                        <span className="font-bold text-foreground">
                          {item.shiftTime} ({formatDurationVi(item.scheduledMinutes)})
                        </span>
                      </div>
                      <div>
                        <span className="font-semibold text-muted-foreground">
                          Giờ vào/ra thực tế (gốc):{' '}
                        </span>
                        <span className="font-bold text-foreground">{item.actualTimes}</span>
                      </div>
                      <div>
                        <span className="font-semibold text-muted-foreground">
                          {item.category === 'overtime' ? 'Xin duyệt: ' : 'Đang thiếu: '}
                        </span>
                        <span className="font-bold text-foreground">
                          {item.whatIsMissingOrRequested}
                        </span>
                      </div>
                    </div>

                    {item.category === 'missing_punch' ? (
                      <div
                        className={`mt-3 rounded-2xl border p-3.5 text-xs leading-5 ${
                          item.hasExplanation
                            ? 'border-emerald-200 bg-emerald-50/40'
                            : 'border-amber-200 bg-amber-50/60'
                        }`}
                      >
                        {item.hasExplanation ? (
                          <p className="font-semibold text-foreground">
                            Giải trình từ nhân viên:{' '}
                            <span className="font-normal">{item.explanationMessage}</span>
                          </p>
                        ) : (
                          <div>
                            <p className="font-bold text-amber-900">Chưa có giải trình</p>
                            <p className="mt-0.5 text-amber-800">
                              Đây là cảnh báo tự động từ hệ thống. Không lấy giờ theo lịch làm bằng
                              chứng và không tự cộng đủ ca.
                            </p>
                          </div>
                        )}
                        <p className="mt-2 font-semibold text-primary">
                          Tác động giờ công: {item.impactSummary}
                        </p>
                      </div>
                    ) : (
                      <div className="mt-3 rounded-2xl border border-blue-200 bg-blue-50/40 p-3.5 text-xs leading-5">
                        <p className="font-semibold text-foreground">
                          Lý do tăng ca: <span className="font-normal">{item.reason}</span>
                        </p>
                        <p className="mt-1.5 font-semibold text-primary">
                          Tác động giờ công: {item.impactSummary}
                        </p>
                      </div>
                    )}

                    {item.status === 'pending' && item.category === 'missing_punch' && (
                      <div className="mt-3 space-y-3">
                        {isExpanded && (
                          <div className="rounded-2xl border border-primary/25 bg-secondary/20 p-3.5 text-xs space-y-2.5">
                            <label className="block font-bold text-foreground">
                              <span>
                                Số phút công thường xác nhận (tối đa {item.scheduledMinutes} phút):
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={item.scheduledMinutes}
                                value={rawMinDraft}
                                onChange={(e) =>
                                  setMinutesDraftById((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.value,
                                  }))
                                }
                                placeholder="Nhập số phút thực tế (không tự điền đủ ca)"
                                className="mt-1.5 h-10 w-full rounded-xl border bg-background px-3 text-xs font-semibold outline-none focus:ring-2 focus:ring-primary/25"
                              />
                            </label>
                            <p className="text-[11px] text-muted-foreground">
                              {validMissingMins
                                ? `Thay đổi sau xác nhận: ${parsedMissingMins} phút công thường (${
                                    parsedMissingMins - item.currentRegularMinutes >= 0 ? '+' : ''
                                  }${parsedMissingMins - item.currentRegularMinutes} phút so với hiện tại ${item.currentRegularMinutes}p). Giờ chấm gốc giữ nguyên.`
                                : 'Vui lòng nhập số phút công thực tế đã đối chiếu (0 đến thời lượng ca).'}
                            </p>
                            <label className="block font-bold text-foreground">
                              <span>Ghi chú xác nhận (tùy chọn):</span>
                              <input
                                type="text"
                                value={noteDraft}
                                onChange={(e) =>
                                  setNoteDraftById((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.value,
                                  }))
                                }
                                placeholder="VD: Đã đối chiếu camera, xác nhận 180 phút công"
                                className="mt-1 h-9 w-full rounded-xl border bg-background px-3 text-xs font-normal outline-none focus:ring-2 focus:ring-primary/25"
                              />
                            </label>
                          </div>
                        )}

                        <div className="flex flex-wrap gap-2">
                          {!isExpanded ? (
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => setExpandedMissingId(item.id)}
                              className="flex min-w-[180px] flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95 transition"
                            >
                              <Check className="size-4" />
                              Xem &amp; xác nhận giờ công
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busyId === item.id || !validMissingMins}
                              onClick={() =>
                                void runDecision(item, true, {
                                  confirmedMinutes: parsedMissingMins,
                                  reviewNote: noteDraft.trim() || undefined,
                                })
                              }
                              className="flex min-w-[180px] flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95 disabled:opacity-50 transition"
                            >
                              <Check className="size-4" />
                              {validMissingMins
                                ? `Xác nhận ${parsedMissingMins} phút giờ công`
                                : 'Nhập số phút để xác nhận'}
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() =>
                              void runDecision(item, false, {
                                reviewNote: noteDraft.trim() || undefined,
                              })
                            }
                            className="flex items-center justify-center gap-1.5 rounded-xl border bg-background px-4 py-2.5 text-xs font-bold hover:bg-muted disabled:opacity-50 transition"
                          >
                            <X className="size-4" />
                            Từ chối
                          </button>
                        </div>
                      </div>
                    )}

                    {item.status === 'pending' && item.category === 'overtime' && (
                      <div className="mt-3 space-y-3">
                        <div className="grid gap-2.5 rounded-2xl border bg-background p-3.5 text-xs sm:grid-cols-2">
                          <label className="block font-bold text-foreground">
                            <span>Số phút tăng ca duyệt (tối đa {maxOtMins} phút):</span>
                            <input
                              type="number"
                              min={0}
                              max={maxOtMins}
                              value={rawOtDraft}
                              onChange={(e) =>
                                setMinutesDraftById((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value,
                                }))
                              }
                              className="mt-1 h-9 w-full rounded-xl border bg-background px-3 text-xs font-semibold outline-none focus:ring-2 focus:ring-primary/25"
                            />
                          </label>
                          <label className="block font-bold text-foreground">
                            <span>Ghi chú duyệt (tùy chọn):</span>
                            <input
                              type="text"
                              value={noteDraft}
                              onChange={(e) =>
                                setNoteDraftById((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value,
                                }))
                              }
                              placeholder="VD: Duyệt ở lại cắm hoa đơn gấp"
                              className="mt-1 h-9 w-full rounded-xl border bg-background px-3 text-xs font-normal outline-none focus:ring-2 focus:ring-primary/25"
                            />
                          </label>
                        </div>

                        <p className="rounded-xl border border-blue-200 bg-blue-50/70 px-3 py-2 text-[11px] text-blue-900">
                          Công thức thử nghiệm: phần làm thêm ngoài ca đã xác nhận được tách riêng trên Bảng lương và tính đúng số phút × đơn giá giờ quy đổi (1×), không nhân hệ số ngày hoặc hệ số tăng ca.
                        </p>

                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={busyId === item.id || !validOtMins}
                            onClick={() =>
                              void runDecision(item, true, {
                                approvedMinutes: parsedOtMins,
                                reviewNote: noteDraft.trim() || undefined,
                              })
                            }
                            className="flex min-w-[180px] flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95 disabled:opacity-50 transition"
                          >
                            <Check className="size-4" />
                            Duyệt {validOtMins ? parsedOtMins : item.proposedMinutes ?? 0} phút tăng ca
                          </button>
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() =>
                              void runDecision(item, false, {
                                reviewNote: noteDraft.trim() || undefined,
                              })
                            }
                            className="flex items-center justify-center gap-1.5 rounded-xl border bg-background px-4 py-2.5 text-xs font-bold hover:bg-muted disabled:opacity-50 transition"
                          >
                            <X className="size-4" />
                            Từ chối
                          </button>
                        </div>
                      </div>
                    )}

                    {item.status !== 'pending' && (
                      <div className="mt-3 rounded-2xl border bg-muted/20 p-3 text-xs text-muted-foreground">
                        <span className="font-semibold text-foreground">Người duyệt: </span>
                        {item.reviewedByName || 'Quản lý'} ·{' '}
                        <span className="font-semibold text-foreground">Thời gian: </span>
                        {formatDateTimeVi(item.reviewedAt)}
                        {item.reviewNote ? ` · Ghi chú: ${item.reviewNote}` : ''}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

function PayrollTab({
  staff,
  lines,
  period,
  isLocked,
  onLock,
  isManager,
  activeUser,
}: {
  staff: UserProfile[];
  lines: DbPayrollLine[];
  period: DbPayrollPeriod | null;
  isLocked: boolean;
  onLock: () => void;
  isManager: boolean;
  activeUser: UserProfile;
}) {
  const displayStaff = isManager
    ? staff
    : staff.filter((s) => s.id === activeUser.id);
  const displayLines = isManager
    ? lines
    : lines.filter((line) => line.employee_id === activeUser.id);

  const visibleFund = displayLines.reduce((sum, l) => sum + Number(l.gross_amount || 0), 0);
  const visiblePending = displayLines.reduce((sum, l) => sum + Number(l.pending_amount || 0), 0);
  const hasPending =
    visiblePending > 0 || displayLines.some((line) => line.confidence === 'pending');

  const periodLabel = period
    ? `Kỳ lương ${period.starts_on} → ${period.ends_on}`
    : 'Chi tiết bảng lương kỳ hiện tại';

  return (
    <>
      <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900">
        <p className="font-bold">Lưu ý công thức thử nghiệm (chưa dùng trả lương thực tế):</p>
        <p className="mt-0.5 text-amber-800">
          Phần <strong>Công trong ca (đã gồm nhân lương theo ngày)</strong> và <strong>Làm thêm ngoài ca đã xác nhận</strong> được tách dòng riêng để đối chiếu. Nhân lương theo ngày áp theo ngày Việt Nam (ca qua nửa đêm tách phần giờ từng ngày, không nhân chồng). Phần làm thêm ngoài ca đã xác nhận tính riêng bằng đúng số phút xác nhận × đơn giá giờ (1×), chưa chốt dùng để chi trả thật.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border bg-card p-5 shadow-2xs">
          <p className="text-xs text-muted-foreground">
            {isManager ? 'Payable đã xác nhận' : 'Lương đã xác nhận của bạn'}
          </p>
          <p className="mt-2 text-2xl font-bold text-emerald-700">
            {formatMoney(visibleFund)}
          </p>
        </div>

        <div className="rounded-2xl border bg-card p-5 shadow-2xs">
          <p className="text-xs text-muted-foreground">
            Tiền công Pending (Đang giữ)
          </p>
          <p className="mt-2 text-2xl font-bold text-amber-600">
            {formatMoney(visiblePending)}
          </p>
        </div>

        <div className="rounded-2xl border bg-card p-5 shadow-2xs">
          <p className="text-xs text-muted-foreground">Trạng thái kỳ lương</p>
          <p className="mt-2 text-2xl font-bold text-foreground">
            {isLocked
              ? 'Đã khóa (Locked)'
              : hasPending
                ? 'Cần đối soát'
                : 'Sẵn sàng chốt'}
          </p>
        </div>
      </div>

      <section className="mt-6 overflow-hidden rounded-[24px] border bg-card shadow-2xs">
        <div className="border-b p-5">
          <p className="eyebrow">{periodLabel}</p>
          <h2 className="mt-1 text-xl font-bold">
            {isManager
              ? 'Toàn bộ nhân sự MEEHOA'
              : `Phiếu lương của ${activeUser.name}`}
          </h2>
        </div>

        <div>
          {displayStaff.map((p, i) => {
            const line = displayLines.find((item) => item.employee_id === p.id);
            const effectiveType =
              isLocked && line?.snapshot_payroll_type ? line.snapshot_payroll_type : p.payrollType;
            const isHourly = effectiveType === 'hourly';
            const effectiveRate =
              isLocked && line?.snapshot_rate != null
                ? Number(line.snapshot_rate)
                : isHourly
                  ? p.hourlyRate
                  : p.monthlySalary;

            const regularMinutes = line?.regular_minutes || 0;
            const overtimeMinutes = line?.overtime_minutes || 0;
            const dayMultiplierMinutes = Number(
              line?.day_multiplier_minutes ?? line?.holiday_minutes ?? 0,
            );
            const dayMultiplierAmount = Number(
              line?.day_multiplier_amount ?? line?.holiday_amount ?? 0,
            );
            const overtimeAmount = Number(line?.overtime_amount || 0);
            const regularBaseAmount1x = Math.max(
              0,
              Number(line?.base_amount || 0) - overtimeAmount - dayMultiplierAmount,
            );
            const inShiftTotalAmount = regularBaseAmount1x + dayMultiplierAmount;
            const dayBreakdown = Array.isArray(line?.day_multiplier_breakdown)
              ? line.day_multiplier_breakdown
              : [];
            const pendingMinutes = line?.pending_minutes || 0;
            const adjustmentAmount = Number(line?.adjustment_amount || 0);
            const pendingAmountLine = Number(line?.pending_amount || 0);
            const gross = Number(line?.gross_amount || 0);

            return (
              <div
                key={p.id}
                className={`flex flex-wrap items-center justify-between gap-3 p-4 sm:px-6 ${i ? 'border-t' : ''}`}
              >
                <div className="flex items-start gap-3">
                  <div className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary text-xs font-bold text-primary">
                    {p.initials}
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-bold text-sm text-foreground">
                        {p.name}
                      </p>
                      <span className="rounded-md bg-secondary px-2 py-0.5 text-[10px] font-bold text-primary">
                        {isHourly
                          ? `Lương giờ (${formatMoney(effectiveRate)}/h)`
                          : `Lương tháng (${formatMoney(effectiveRate)})`}
                      </span>
                      {line?.is_locked && (
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                          Đã khóa snapshot
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
                      <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-800">
                        Công chuẩn trong ca (1×): {formatHours(regularMinutes)} ({formatMoney(regularBaseAmount1x)})
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 font-semibold ${
                          dayMultiplierMinutes > 0 || dayMultiplierAmount > 0
                            ? 'bg-purple-50 text-purple-900 border border-purple-200'
                            : 'bg-muted/70 text-muted-foreground'
                        }`}
                      >
                        Cộng nhân lương theo ngày: {formatHours(dayMultiplierMinutes)} (+
                        {formatMoney(dayMultiplierAmount)})
                      </span>
                      {dayMultiplierAmount > 0 && (
                        <span className="rounded-md bg-emerald-100 px-2 py-0.5 font-bold text-emerald-900">
                          Tổng công trong ca: {formatMoney(inShiftTotalAmount)}
                        </span>
                      )}
                      <span
                        className={`rounded-md px-2 py-0.5 font-semibold ${
                          overtimeMinutes > 0 || overtimeAmount > 0
                            ? 'bg-blue-50 text-blue-800 border border-blue-200'
                            : 'bg-muted/70 text-muted-foreground'
                        }`}
                      >
                        Làm thêm ngoài ca đã xác nhận (1× thử nghiệm):{' '}
                        {overtimeMinutes > 0
                          ? `${overtimeMinutes}p (${formatMoney(overtimeAmount)})`
                          : `0p (${formatMoney(0)})`}
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 font-semibold ${
                          pendingMinutes > 0 || pendingAmountLine > 0
                            ? 'bg-amber-50 text-amber-800'
                            : 'bg-muted/70 text-muted-foreground'
                        }`}
                      >
                        Chờ xác nhận (chưa tính lương):{' '}
                        {pendingMinutes > 0 ? `${pendingMinutes}p` : formatHours(pendingMinutes)} (
                        {formatMoney(pendingAmountLine)})
                      </span>
                      {adjustmentAmount !== 0 && (
                        <span className="rounded-md bg-muted px-2 py-0.5 font-semibold text-foreground">
                          Điều chỉnh: {formatMoney(adjustmentAmount)}
                        </span>
                      )}
                    </div>
                    {dayBreakdown.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                        <span className="font-semibold text-muted-foreground">
                          Chi tiết công theo ngày (giờ VN):
                        </span>
                        {dayBreakdown.map((entry) => {
                          const dmDateLabel = `${entry.work_date.slice(8, 10)}/${entry.work_date.slice(5, 7)}`;
                          const hoursNum = Math.round((Number(entry.minutes || 0) / 60) * 10) / 10;
                          const mult = Number(entry.multiplier || 1);
                          const isMultiplied = mult !== 1;
                          return (
                            <span
                              key={`${p.id}-${entry.work_date}`}
                              className={`rounded-md border px-2 py-0.5 font-semibold ${
                                isMultiplied
                                  ? 'border-amber-200 bg-amber-50/90 text-amber-950'
                                  : 'border-slate-200 bg-slate-50 text-slate-700'
                              }`}
                            >
                              {dmDateLabel}
                              {entry.label ? ` (${entry.label})` : ''}: {hoursNum}g ×{' '}
                              {formatMultiplierVi(mult)} ={' '}
                              {formatMoney(Number(entry.total_amount || 0))}
                              {isMultiplied
                                ? ` (+${formatMoney(Number(entry.extra_amount || 0))})`
                                : ''}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                <div className="text-right">
                  <p className="font-bold text-base text-foreground">
                    {formatMoney(gross)}
                  </p>
                  <p className={`text-[11px] font-semibold ${line?.confidence === 'pending' ? 'text-amber-600' : 'text-emerald-600'}`}>
                    {line?.confidence === 'pending' ? 'Đang chờ đối soát' : 'Sẵn sàng thanh toán'}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {isManager && (
        <div className="mt-5">
          <button
            type="button"
            onClick={onLock}
            disabled={isLocked || hasPending}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-primary px-5 py-4 text-sm font-bold text-primary-foreground shadow-md hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-40 transition"
          >
            <Lock className="size-4" />
            {isLocked
              ? 'Bảng lương kỳ này đã được khóa và lưu Snapshot'
              : hasPending
                ? 'Cần duyệt hết các mục Pending trước khi khóa lương'
                : 'Khóa & Chốt bảng lương kỳ hiện tại'}
          </button>
        </div>
      )}
    </>
  );
}

function formatPunchTime(iso: string) {
  return new Date(iso).toLocaleTimeString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function formatVnShortDate(iso: string) {
  return new Date(iso).toLocaleDateString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function CheckinTab({
  activeUser,
  shopSettings,
  onPunchRecorded,
  onExceptionSubmitted,
}: {
  activeUser: UserProfile;
  shopSettings: {
    lat: number;
    lng: number;
    radius: number;
    maxGpsAccuracy?: number;
    storeName: string;
    requireGeofence?: boolean;
    timezone?: string;
  };
  onPunchRecorded: (ev: 'check_in' | 'check_out') => void | Promise<void>;
  onExceptionSubmitted?: () => void | Promise<void>;
}) {
  const [locating, setLocating] = useState(false);
  const [userCoords, setUserCoords] = useState<{
    lat: number;
    lng: number;
    accuracy: number;
  } | null>(null);
  const [distanceToShop, setDistanceToShop] = useState<number | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [lastPunchNotice, setLastPunchNotice] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<DbAttendanceDashboard | null>(null);
  const [otReasonByShift, setOtReasonByShift] = useState<Record<string, string>>({});
  const [submittingOtShiftId, setSubmittingOtShiftId] = useState<string | null>(null);
  const [myExceptions, setMyExceptions] = useState<EmployeeExceptionItem[]>([]);
  const [explainingId, setExplainingId] = useState<string | null>(null);
  const [explanationMsg, setExplanationMsg] = useState('');
  const [submittingExpl, setSubmittingExpl] = useState(false);

  const shopLocation = useMemo(
    () => ({ lat: shopSettings.lat, lng: shopSettings.lng }),
    [shopSettings.lat, shopSettings.lng],
  );
  const maxAccuracy = shopSettings.maxGpsAccuracy ?? 150;
  const activeUserId = activeUser.id;
  const shopTimezone = shopSettings.timezone || 'Asia/Ho_Chi_Minh';

  const loadShiftSnapshot = useCallback(
    async (employeeId: string) => {
      const [dash, excs] = await Promise.all([
        fetchAttendanceDashboard(employeeId, shopTimezone),
        fetchMyExceptions(employeeId),
      ]);
      const allRelevant = [
        ...(dash.activeShift ? [dash.activeShift] : []),
        ...dash.completedTodayShifts,
      ];
      let coords: { lat: number; lng: number; accuracy: number } | null = null;
      let dist: number | null = null;
      const latestEvent = allRelevant
        .flatMap((s) => s.events)
        .sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))[0];
      if (latestEvent?.latitude != null && latestEvent?.longitude != null) {
        coords = {
          lat: latestEvent.latitude,
          lng: latestEvent.longitude,
          accuracy: Math.round(latestEvent.accuracy_meters || 0),
        };
      }
      if (typeof latestEvent?.distance_meters === 'number') {
        dist = Math.round(latestEvent.distance_meters);
      }
      return { dash, excs, coords, dist };
    },
    [shopTimezone],
  );

  const refreshShiftState = useCallback(
    async (employeeId: string) => {
      try {
        const snap = await loadShiftSnapshot(employeeId);
        setDashboard(snap.dash);
        setMyExceptions(snap.excs);
        if (snap.coords) setUserCoords(snap.coords);
        if (snap.dist !== null) setDistanceToShop(snap.dist);
      } catch (err) {
        console.warn('Failed to load shift state:', err);
      }
    },
    [loadShiftSnapshot],
  );

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const snap = await loadShiftSnapshot(activeUserId);
        if (!active) return;
        setDashboard(snap.dash);
        setMyExceptions(snap.excs);
        if (snap.coords) setUserCoords(snap.coords);
        if (snap.dist !== null) setDistanceToShop(snap.dist);
      } catch (err) {
        console.warn('Failed to load shift state:', err);
      }
    })();
    return () => {
      active = false;
    };
  }, [activeUserId, loadShiftSnapshot]);

  const activeShift = dashboard?.activeShift ?? null;
  const completedTodayShifts = dashboard?.completedTodayShifts ?? [];
  const nextShift = dashboard?.nextShift ?? null;

  const handleFetchGpsAndPunch = (eventType: 'check_in' | 'check_out') => {
    setLocating(true);
    setGpsError(null);
    setLastPunchNotice(null);

    if (!navigator.geolocation) {
      setLocating(false);
      setGpsError('Thiết bị/trình duyệt không hỗ trợ định vị GPS. Không thể chấm công.');
      return;
    }

    if (!activeShift) {
      setLocating(false);
      setGpsError('Hiện chưa có ca làm việc mở chấm công. Vui lòng kiểm tra Lịch làm.');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        let measuredDist: number | null = null;
        let measuredAcc: number | null = null;
        try {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          const acc = Math.round(pos.coords.accuracy);
          measuredAcc = acc;
          setUserCoords({ lat, lng, accuracy: acc });

          const dist = Math.round(distanceMeters(shopLocation, { lat, lng }));
          measuredDist = dist;
          setDistanceToShop(dist);

          if (acc > maxAccuracy) {
            throw new Error(`GPS_ACCURACY_TOO_LOW:${acc}`);
          }
          if (shopSettings.requireGeofence !== false && dist > shopSettings.radius) {
            throw new Error(`OUTSIDE_GEOFENCE:${dist}`);
          }

          const saved = await recordAttendance({
            organizationId: activeUser.organizationId || '',
            employeeId: activeUser.id,
            shiftId: activeShift.id,
            event: eventType,
            lat,
            lng,
            accuracy: acc,
          });

          const savedTime = formatPunchTime(saved.occurred_at);
          setLastPunchNotice(
            eventType === 'check_in'
              ? `Máy chủ đã lưu Check-in lúc ${savedTime}.`
              : `Máy chủ đã lưu Check-out lúc ${savedTime}.`,
          );
          setGpsError(null);
          await refreshShiftState(activeUserId);
          await onPunchRecorded(eventType);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('NETWORK_ERROR')) {
            setGpsError(
              'Mất kết nối mạng — lượt chấm CHƯA được máy chủ xác nhận. Khi có mạng lại, bấm thử lại (hệ thống tự chống trùng lượt).',
            );
          } else if (msg.includes('OUTSIDE_GEOFENCE')) {
            setGpsError(
              `Bạn đang ở ngoài phạm vi shop (${measuredDist ?? '?'}m / cho phép ${shopSettings.radius}m).`,
            );
          } else if (msg.includes('GPS_ACCURACY_TOO_LOW')) {
            setGpsError(
              `Độ chính xác GPS chưa đạt (±${measuredAcc ?? '?'}m > ${maxAccuracy}m). Hãy đứng yên vài giây, bật Vị trí chính xác và thử lại.`,
            );
          } else if (msg.includes('PAYROLL_PERIOD_LOCKED')) {
            setGpsError('Kỳ lương chứa ca này đã khóa, không thể ghi nhận thêm lượt chấm.');
          } else if (msg.includes('SHIFT_OUTSIDE_ALLOWED_WINDOW')) {
            setGpsError('Ngoài khung giờ cho phép chấm công của ca (trước 2h đến sau ca 6h).');
          } else if (msg.includes('NO_SCHEDULED_SHIFT') || msg.includes('SHIFT_NOT_FOUND')) {
            setGpsError('Không tìm thấy ca làm việc hợp lệ để chấm công.');
          } else if (msg.includes('ALREADY_CHECKED_IN')) {
            setGpsError('Ca này đã được check-in trước đó.');
          } else if (msg.includes('CHECK_IN_REQUIRED')) {
            setGpsError('Chưa có check-in hợp lệ cho ca này nên chưa thể check-out.');
          } else if (msg.includes('SHIFT_ALREADY_COMPLETED') || msg.includes('ALREADY_CHECKED_OUT')) {
            setGpsError('Ca này đã được check-out và hoàn tất.');
          } else {
            setGpsError('Chấm công chưa được máy chủ xác nhận. Vui lòng thử lại hoặc báo quản lý.');
          }
        } finally {
          setLocating(false);
        }
      },
      (geoErr) => {
        setLocating(false);
        if (geoErr?.code === 1) {
          setGpsError('Trình duyệt chưa được cấp quyền Vị trí (GPS). Hãy bật quyền vị trí trong Cài đặt Safari/iPhone.');
        } else if (geoErr?.code === 3) {
          setGpsError('Hết thời gian chờ lấy GPS. Hãy ra gần cửa hoặc bật Vị trí chính xác rồi thử lại.');
        } else {
          setGpsError('Không lấy được vị trí GPS hiện tại. Hãy kiểm tra GPS và thử lại.');
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  };

  const handleSendExplanation = async (exc: EmployeeExceptionItem) => {
    if (!explanationMsg.trim() || !activeUser.organizationId) return;
    setSubmittingExpl(true);
    try {
      await submitExplanation({
        organizationId: activeUser.organizationId,
        exceptionId: exc.id,
        employeeId: activeUser.id,
        message: explanationMsg.trim(),
      });
      setExplainingId(null);
      setExplanationMsg('');
      await refreshShiftState(activeUserId);
      if (onExceptionSubmitted) await onExceptionSubmitted();
    } catch (err) {
      setGpsError(err instanceof Error ? err.message : 'Không gửi được giải trình');
    } finally {
      setSubmittingExpl(false);
    }
  };

  const handleSubmitOvertime = async (shiftId: string, extraMinutes: number) => {
    if (!shiftId || extraMinutes <= 0) return;
    setSubmittingOtShiftId(shiftId);
    setGpsError(null);
    try {
      const reason = (otReasonByShift[shiftId] || '').trim();
      await submitOvertimeRequest({
        shiftId,
        requestedMinutes: extraMinutes,
        reason: reason || undefined,
      });
      setOtReasonByShift((prev) => ({ ...prev, [shiftId]: '' }));
      await refreshShiftState(activeUserId);
      if (onExceptionSubmitted) await onExceptionSubmitted();
    } catch (err) {
      setGpsError(err instanceof Error ? err.message : 'Không gửi được yêu cầu tăng ca');
    } finally {
      setSubmittingOtShiftId(null);
    }
  };

  const isInside = distanceToShop !== null ? distanceToShop <= shopSettings.radius : true;
  const activeCheckInEvt = activeShift?.events.find((e) => e.event === 'check_in') ?? null;
  const isCheckedInActive = Boolean(activeShift && activeShift.status === 'in_progress');

  const renderCompletedShiftCard = (doneShift: DbAttendanceDashboardShift) => {
    const evIn = doneShift.events.find((e) => e.event === 'check_in') ?? null;
    const evOut = doneShift.events.find((e) => e.event === 'check_out') ?? null;
    const extraMins = evOut
      ? Math.max(
          0,
          Math.floor(
            (new Date(evOut.occurred_at).getTime() - new Date(doneShift.ends_at).getTime()) /
              60000,
          ),
        )
      : 0;
    const otReq = doneShift.overtimeRequest;
    const submittingOt = submittingOtShiftId === doneShift.id;

    return (
      <div
        key={doneShift.id}
        className="rounded-2xl border border-emerald-200 bg-emerald-50/90 p-4 text-left text-emerald-950 space-y-2.5"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
              Đã hoàn thành ca hôm nay
            </p>
            <p className="mt-1 text-base font-bold text-foreground">
              {formatShiftSlotVn(doneShift.starts_at, doneShift.ends_at)}
            </p>
            {doneShift.note && (
              <p className="mt-0.5 text-xs text-muted-foreground">{doneShift.note}</p>
            )}
          </div>
          <CheckCircle2 className="size-5 shrink-0 text-emerald-600 mt-0.5" />
        </div>

        <div className="rounded-xl border border-emerald-200/80 bg-white/90 p-3 text-xs space-y-1">
          <p className="font-semibold text-emerald-900">
            Giờ vào:{' '}
            {evIn
              ? `${formatPunchTime(evIn.occurred_at)} · ${formatVnShortDate(evIn.occurred_at)}${
                  typeof evIn.distance_meters === 'number'
                    ? ` (cách tiệm ${Math.round(evIn.distance_meters)}m)`
                    : ''
                }`
              : '—'}
          </p>
          <p className="font-semibold text-emerald-900">
            Giờ ra:{' '}
            {evOut
              ? `${formatPunchTime(evOut.occurred_at)} · ${formatVnShortDate(evOut.occurred_at)}${
                  typeof evOut.distance_meters === 'number'
                    ? ` (cách tiệm ${Math.round(evOut.distance_meters)}m)`
                    : ''
                }`
              : '—'}
          </p>
          <p className="text-[11px] text-emerald-700 pt-0.5">
            Giờ chấm gốc đã lưu trên máy chủ và giữ nguyên.
          </p>
        </div>

        {extraMins > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950 space-y-2">
            <p className="text-xs font-semibold leading-relaxed">
              {formatExtraAfterShiftWarning(extraMins)}
            </p>
            {otReq ? (
              <div className="rounded-lg border border-amber-300/70 bg-white/80 p-2.5 text-xs">
                <p className="font-bold text-amber-900">
                  {otReq.status === 'approved'
                    ? `Đã duyệt tăng ca: ${otReq.approved_minutes ?? otReq.requested_minutes} phút`
                    : otReq.status === 'rejected'
                      ? `Yêu cầu tăng ca (${otReq.requested_minutes} phút) không được duyệt`
                      : `Đã gửi yêu cầu tăng ca ${otReq.requested_minutes} phút — Chờ quản lý duyệt (chưa tính vào lương)`}
                </p>
                {otReq.reason && <p className="mt-1 text-muted-foreground">Lý do: {otReq.reason}</p>}
              </div>
            ) : (
              <div className="space-y-2">
                <input
                  type="text"
                  value={otReasonByShift[doneShift.id] || ''}
                  onChange={(e) =>
                    setOtReasonByShift((prev) => ({
                      ...prev,
                      [doneShift.id]: e.target.value,
                    }))
                  }
                  placeholder="Lý do làm thêm / người yêu cầu ở lại (tuỳ chọn)..."
                  className="h-9 w-full rounded-xl border border-amber-300 bg-white px-3 text-xs outline-none focus:border-primary"
                />
                <button
                  type="button"
                  disabled={submittingOt}
                  onClick={() => void handleSubmitOvertime(doneShift.id, extraMins)}
                  className="w-full rounded-xl bg-amber-600 px-3 py-2 text-xs font-bold text-white hover:bg-amber-700 transition disabled:opacity-60"
                >
                  {submittingOt
                    ? 'Đang gửi yêu cầu...'
                    : `Gửi yêu cầu tăng ca (${extraMins} phút)`}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-md space-y-4">
      <section className="rounded-[32px] border bg-card p-6 text-center shadow-md">
        <div className="mx-auto grid size-14 place-items-center rounded-2xl bg-secondary text-primary shadow-xs">
          <LocateFixed className="size-7" />
        </div>

        <p className="mt-4 eyebrow">Chấm công GPS tại tiệm</p>
        <p className="mt-1 text-xs text-muted-foreground flex items-center justify-center gap-1">
          <Building2 className="size-3.5" />
          {shopSettings.storeName} · Bán kính {shopSettings.radius}m
        </p>

        {lastPunchNotice && (
          <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-bold text-emerald-900">
            {lastPunchNotice}
          </div>
        )}

        {activeShift ? (
          <>
            <p className="mt-4 text-[11px] font-bold uppercase tracking-wider text-primary">
              {isCheckedInActive ? 'Ca đang làm (đã Check-in)' : 'Ca đang mở chấm công'}
            </p>
            <h2 className="mt-1 text-2xl font-bold tracking-tight">
              {formatShiftSlotVn(activeShift.starts_at, activeShift.ends_at)}
            </h2>
            {activeShift.note && (
              <p className="mt-1 text-xs text-muted-foreground">{activeShift.note}</p>
            )}

            <div className="my-5 rounded-2xl border bg-muted/40 p-4 text-left">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-muted-foreground">
                  Khoảng cách tới shop:
                </span>
                <span
                  className={`text-xs font-bold ${
                    distanceToShop === null
                      ? 'text-muted-foreground'
                      : isInside
                        ? 'text-emerald-700'
                        : 'text-amber-600'
                  }`}
                >
                  {distanceToShop === null
                    ? 'Sẵn sàng lấy GPS'
                    : `${distanceToShop}m (${isInside ? 'Trong vùng shop' : 'Ngoài vùng'})`}
                </span>
              </div>

              {gpsError && (
                <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
                  {gpsError}
                </p>
              )}
              {userCoords && (
                <p className="mt-2 text-[11px] font-mono text-muted-foreground">
                  GPS: {userCoords.lat.toFixed(5)}, {userCoords.lng.toFixed(5)} (±
                  {userCoords.accuracy}m)
                </p>
              )}
            </div>

            {isCheckedInActive ? (
              <div className="space-y-4">
                <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-emerald-800">
                  <CheckCircle2 className="mx-auto size-6 text-emerald-600" />
                  <p className="mt-2 font-bold text-sm">
                    Đã Check-in (máy chủ xác nhận lúc{' '}
                    {activeCheckInEvt ? formatPunchTime(activeCheckInEvt.occurred_at) : '--:--'})
                  </p>
                  <p className="mt-1 text-xs text-emerald-700">
                    Giờ chấm gốc được giữ nguyên · Vui lòng check-out khi tan ca
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => handleFetchGpsAndPunch('check_out')}
                  disabled={locating}
                  className="w-full rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm font-bold text-rose-700 hover:bg-rose-100 transition disabled:opacity-50"
                >
                  {locating ? 'Đang gửi lên máy chủ...' : 'Check-out kết thúc ca'}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => handleFetchGpsAndPunch('check_in')}
                disabled={locating}
                className="w-full rounded-2xl bg-primary px-5 py-5 text-base font-bold text-primary-foreground shadow-lg shadow-emerald-950/15 hover:opacity-95 transition disabled:opacity-60"
              >
                {locating ? 'Đang xác minh GPS & chờ máy chủ...' : 'Bấm Check-in bằng GPS'}
              </button>
            )}
          </>
        ) : completedTodayShifts.length > 0 ? (
          <div className="mt-4 space-y-3">
            {completedTodayShifts.map(renderCompletedShiftCard)}
          </div>
        ) : (
          <div className="mt-5 rounded-2xl border bg-muted/40 p-4 text-left">
            <p className="text-sm font-bold text-foreground">Hôm nay không có ca làm việc</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {nextShift
                ? 'Chưa đến giờ mở chấm công. Xem lịch ca tiếp theo ở thẻ bên dưới.'
                : 'Hiện chưa có ca nào được xếp trong lịch làm.'}
            </p>
          </div>
        )}

        <p className="mt-5 flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
          <ShieldCheck className="size-3.5 text-emerald-600" />
          Chỉ báo thành công khi máy chủ xác nhận · Idempotency Key chống trùng
        </p>
      </section>

      {activeShift && completedTodayShifts.length > 0 && (
        <section className="rounded-[28px] border bg-card p-4 shadow-xs space-y-3">
          {completedTodayShifts.map(renderCompletedShiftCard)}
        </section>
      )}

      {nextShift && (
        <section className="rounded-[28px] border bg-muted/30 p-5 shadow-xs text-left">
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Ca tiếp theo
          </p>
          <p className="mt-1 text-base font-bold text-foreground">
            {formatShiftSlotVn(nextShift.starts_at, nextShift.ends_at)}
          </p>
          {nextShift.note && (
            <p className="mt-0.5 text-xs text-muted-foreground">{nextShift.note}</p>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            Chưa đến giờ chấm công · Mở chấm từ{' '}
            {formatPunchTime(nextShift.punchOpensAt).slice(0, 5)} ngày{' '}
            {formatVnShortDate(nextShift.punchOpensAt)}.
          </p>
        </section>
      )}

      {myExceptions.length > 0 && (
        <section className="rounded-[28px] border bg-card p-5 shadow-xs">
          <p className="eyebrow">Ngoại lệ & Giải trình của tôi</p>
          <h3 className="mt-1 text-base font-bold">
            Cần giải trình để tính công ({myExceptions.length})
          </h3>
          <div className="mt-3 space-y-3">
            {myExceptions.map((exc) => (
              <div key={exc.id} className="rounded-2xl border bg-muted/30 p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-foreground">
                    {exc.kind === 'missing_check_out'
                      ? 'Quên Check-out'
                      : exc.kind === 'missing_check_in'
                        ? 'Quên Check-in'
                        : exc.kind === 'late'
                          ? 'Đi trễ'
                          : exc.kind === 'early_leave'
                            ? 'Về sớm'
                            : exc.kind}
                  </span>
                  <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                    {exc.explanationStatus === 'submitted' ? 'Đã gửi giải trình' : 'Chờ giải trình'}
                  </span>
                </div>
                {exc.shiftStartsAt && exc.shiftEndsAt && (
                  <p className="mt-1 text-muted-foreground">
                    Ca: {new Date(exc.shiftStartsAt).toLocaleDateString('vi-VN')} ·{' '}
                    {formatShiftRange(exc.shiftStartsAt, exc.shiftEndsAt)}
                  </p>
                )}
                {exc.explanationMessage && (
                  <p className="mt-1.5 text-foreground">
                    Nội dung đã gửi: <span className="italic">{exc.explanationMessage}</span>
                  </p>
                )}
                {exc.explanationStatus !== 'submitted' && (
                  explainingId === exc.id ? (
                    <div className="mt-2.5 space-y-2">
                      <textarea
                        rows={2}
                        value={explanationMsg}
                        onChange={(e) => setExplanationMsg(e.target.value)}
                        placeholder="Nhập lý do (vd: Tối qua đóng tiệm vội nên quên bấm check-out lúc 12:00)"
                        className="w-full rounded-xl border bg-background p-2.5 text-xs outline-none focus:ring-2 focus:ring-primary/25"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => void handleSendExplanation(exc)}
                          disabled={submittingExpl || !explanationMsg.trim()}
                          className="flex-1 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground disabled:opacity-50"
                        >
                          {submittingExpl ? 'Đang gửi...' : 'Gửi giải trình'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setExplainingId(null);
                            setExplanationMsg('');
                          }}
                          className="rounded-xl border bg-background px-3 py-2 text-xs font-bold"
                        >
                          Hủy
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setExplainingId(exc.id);
                        setExplanationMsg('');
                      }}
                      className="mt-2 rounded-xl border bg-background px-3 py-1.5 text-xs font-bold text-primary hover:bg-muted"
                    >
                      Viết giải trình
                    </button>
                  )
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function SettingsTab({
  activeUser,
  settings,
  onUpdateSettings,
  staff,
  onResetDemoData,
  onUpdateStaff,
  onReloadStaff,
  onSaveStaffEdit,
  onAddNewStaff,
  wageHistories,
  onAddWageHistory,
  dayMultipliers,
  dayMultiplierHistories,
  onSaveDayMultipliers,
  onRemoveDayMultiplier,
  onSaved,
}: {
  activeUser: UserProfile;
  onSaveStaffEdit?: (staff: UserProfile) => void;
  onAddNewStaff?: (staff: UserProfile) => void;
  settings: ShopSettingsConfig;
  onUpdateSettings: (s: ShopSettingsConfig) => void;
  staff: UserProfile[];
  onUpdateStaff: React.Dispatch<React.SetStateAction<UserProfile[]>>;
  onReloadStaff?: () => Promise<void>;
  wageHistories: WageHistoryRecord[];
  onAddWageHistory: (wh: WageHistoryRecord) => void;
  dayMultipliers: DbDayMultiplier[];
  dayMultiplierHistories: DbDayMultiplierHistory[];
  onSaveDayMultipliers: (input: {
    dates: string[];
    multiplier: number;
    label?: string;
    note?: string;
  }) => Promise<void>;
  onRemoveDayMultiplier: (input: { workDate: string; note?: string }) => Promise<void>;
  onSaved: (msg: string) => void;
  onResetDemoData?: () => void;
}) {
  const [section, setSection] = useState<'salary' | 'multipliers' | 'google' | 'rules' | 'history'>(
    'salary',
  );
  const [editingStaff, setEditingStaff] = useState<UserProfile | null>(null);
  const [addStaffModal, setAddStaffModal] = useState(false);
  const [bulkStaffModal, setBulkStaffModal] = useState(false);
  const [bulkStaffText, setBulkStaffText] = useState('');
  const [bulkStaffLoading, setBulkStaffLoading] = useState(false);
  const [googleState, setGoogleState] = useState<GoogleLinkAdminState>({
    pendingRequests: [],
    activeLinks: [],
    histories: [],
  });
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleError, setGoogleError] = useState('');
  const [latestIssuedLink, setLatestIssuedLink] = useState<ActivationLinkIssueResult | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const isOwner = activeUser.role === 'owner';

  const refreshGoogleAdminState = useCallback(async () => {
    try {
      const next = await fetchGoogleLinkAdminState();
      setGoogleState(next);
      setGoogleError('');
    } catch (err: unknown) {
      setGoogleError(formatBusinessError(err, 'Không tải được trạng thái liên kết Google'));
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    void Promise.resolve().then(async () => {
      if (mounted) await refreshGoogleAdminState();
    });
    return () => {
      mounted = false;
    };
  }, [refreshGoogleAdminState]);

  const handleCreateActivationLink = async (profile: UserProfile) => {
    setGoogleBusy(true);
    setGoogleError('');
    setCopiedLink(false);
    try {
      const issued = await createStaffActivationLink(profile.id, 24);
      setLatestIssuedLink(issued);
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(issued.activationUrl).catch(() => undefined);
        setCopiedLink(true);
      }
      await refreshGoogleAdminState();
      onSaved(`Đã tạo link kích hoạt riêng cho ${profile.employeeCode}. Hãy gửi riêng cho đúng người.`);
    } catch (err: unknown) {
      setGoogleError(formatBusinessError(err, 'Không tạo được link kích hoạt'));
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleCancelActivationLink = async (profile: UserProfile) => {
    setGoogleBusy(true);
    setGoogleError('');
    try {
      await cancelStaffActivationLink(profile.id);
      if (latestIssuedLink?.profileId === profile.id) {
        setLatestIssuedLink(null);
      }
      await refreshGoogleAdminState();
      onSaved(`Đã hủy link kích hoạt của ${profile.employeeCode}`);
    } catch (err: unknown) {
      setGoogleError(formatBusinessError(err, 'Không hủy được link kích hoạt'));
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleApproveGoogleRequest = async (requestId: string) => {
    if (!isOwner) return;
    setGoogleBusy(true);
    setGoogleError('');
    try {
      await approveGoogleLinkRequest(requestId);
      if (onReloadStaff) await onReloadStaff();
      await refreshGoogleAdminState();
      onSaved('Đã duyệt liên kết Google và mở quyền đăng nhập nhân viên.');
    } catch (err: unknown) {
      setGoogleError(formatBusinessError(err, 'Không duyệt được yêu cầu liên kết'));
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleRejectGoogleRequest = async (requestId: string) => {
    if (!isOwner) return;
    setGoogleBusy(true);
    setGoogleError('');
    try {
      await rejectGoogleLinkRequest(requestId);
      await refreshGoogleAdminState();
      onSaved('Đã từ chối yêu cầu liên kết Google.');
    } catch (err: unknown) {
      setGoogleError(formatBusinessError(err, 'Không từ chối được yêu cầu'));
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleUnlinkGoogle = async (profile: UserProfile) => {
    if (!isOwner) return;
    setGoogleBusy(true);
    setGoogleError('');
    try {
      await unlinkStaffGoogleIdentity(profile.id);
      if (onReloadStaff) await onReloadStaff();
      await refreshGoogleAdminState();
      onSaved(`Đã gỡ Gmail cũ của ${profile.employeeCode}. Có thể tạo link mới khi cần.`);
    } catch (err: unknown) {
      setGoogleError(formatBusinessError(err, 'Không gỡ được liên kết Google'));
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleRevokeStaff = async (profile: UserProfile) => {
    if (!isOwner) return;
    setGoogleBusy(true);
    setGoogleError('');
    try {
      await revokeStaffAccess(profile.id);
      if (onReloadStaff) await onReloadStaff();
      await refreshGoogleAdminState();
      onSaved(`Đã thu hồi quyền truy cập của ${profile.employeeCode}.`);
    } catch (err: unknown) {
      setGoogleError(formatBusinessError(err, 'Không thu hồi được quyền nhân sự'));
    } finally {
      setGoogleBusy(false);
    }
  };

  const defaultTodayIso = useMemo(() => localDateIso(new Date()), []);
  const [dmDateMode, setDmDateMode] = useState<'single' | 'range'>('single');
  const [dmPickDate, setDmPickDate] = useState(defaultTodayIso);
  const [dmSelectedDates, setDmSelectedDates] = useState<string[]>([]);
  const [dmRangeStart, setDmRangeStart] = useState(defaultTodayIso);
  const [dmRangeEnd, setDmRangeEnd] = useState(defaultTodayIso);
  const [dmMultiplierText, setDmMultiplierText] = useState('2');
  const [dmLabel, setDmLabel] = useState('');
  const [dmNote, setDmNote] = useState('');
  const [dmBusy, setDmBusy] = useState(false);
  const [dmError, setDmError] = useState('');

  const activeDayMultipliers = useMemo(
    () =>
      dayMultipliers
        .filter((dm) => dm.active !== false && Number(dm.multiplier) !== 1)
        .sort((a, b) => a.work_date.localeCompare(b.work_date)),
    [dayMultipliers],
  );

  const staffNameById = useMemo(
    () => new Map(staff.map((m) => [m.id, `${m.name} (${m.employeeCode})`])),
    [staff],
  );

  const previewTargetDates = useMemo(() => {
    if (dmDateMode === 'single') {
      if (dmSelectedDates.length > 0) return dmSelectedDates;
      return dmPickDate ? [dmPickDate] : [];
    }
    if (!dmRangeStart || !dmRangeEnd || dmRangeEnd < dmRangeStart) return [];
    const out: string[] = [];
    const cur = new Date(`${dmRangeStart}T12:00:00Z`);
    const end = new Date(`${dmRangeEnd}T12:00:00Z`);
    while (cur <= end && out.length < 62) {
      out.push(cur.toISOString().slice(0, 10));
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    return out;
  }, [dmDateMode, dmSelectedDates, dmPickDate, dmRangeStart, dmRangeEnd]);

  const handleAddSingleDmDate = () => {
    setDmError('');
    if (!dmPickDate) return;
    setDmSelectedDates((prev) =>
      prev.includes(dmPickDate) ? prev : [...prev, dmPickDate].sort(),
    );
  };

  const handleSaveDmSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    setDmError('');
    if (previewTargetDates.length === 0) {
      setDmError('Vui lòng chọn ít nhất 1 ngày hợp lệ (hoặc Từ ngày <= Đến ngày).');
      return;
    }
    const normalizedNum = Number(dmMultiplierText.trim().replace(',', '.'));
    if (!Number.isFinite(normalizedNum) || normalizedNum < 1 || normalizedNum > 10) {
      setDmError('Hệ số phải nằm trong khoảng từ 1 đến 10 (ví dụ: 1,5 hoặc 2).');
      return;
    }
    setDmBusy(true);
    try {
      await onSaveDayMultipliers({
        dates: previewTargetDates,
        multiplier: Math.round(normalizedNum * 100) / 100,
        label: dmLabel.trim() || undefined,
        note: dmNote.trim() || undefined,
      });
      setDmSelectedDates([]);
      setDmNote('');
    } catch (err: unknown) {
      setDmError(formatBusinessError(err, 'Không thể lưu hệ số ngày'));
    } finally {
      setDmBusy(false);
    }
  };

  const handleRemoveDm = async (workDate: string) => {
    if (!isOwner) return;
    setDmError('');
    setDmBusy(true);
    try {
      await onRemoveDayMultiplier({ workDate });
    } catch (err: unknown) {
      setDmError(formatBusinessError(err, 'Không thể đưa ngày về hệ số 1×'));
    } finally {
      setDmBusy(false);
    }
  };

  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newRole, setNewRole] = useState<Role>('employee');
  const [newType, setNewType] = useState<PayrollType>('hourly');
  const [newRate, setNewRate] = useState(25000);
  const [newApprovedManagerEmail, setNewApprovedManagerEmail] = useState('');

  const handleSaveStaffEdit = () => {
    if (!editingStaff) return;
    if (onSaveStaffEdit) {
      onSaveStaffEdit(editingStaff);
    }
    onUpdateStaff((prev) =>
      prev.map((s) => (s.id === editingStaff.id ? editingStaff : s)),
    );
    onAddWageHistory({
      id: 'wh-' + Date.now(),
      employeeName: editingStaff.name,
      payrollType: editingStaff.payrollType,
      rate:
        editingStaff.payrollType === 'hourly'
          ? editingStaff.hourlyRate
          : editingStaff.monthlySalary,
      effectiveDate: editingStaff.effectiveDate,
      note: 'Điều chỉnh mức lương',
      createdAt: new Date().toISOString().slice(0, 10),
    });
    setEditingStaff(null);
    onSaved('Đã cập nhật mức lương nhân viên');
  };

  const handleBulkStaffImport = async () => {
    const rows = bulkStaffText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (rows.length === 0) return;

    setBulkStaffLoading(true);
    try {
      const payload = rows.map((line, idx) => {
        const [code = '', name = '', roleRaw = 'employee', typeRaw = 'hourly', rateRaw = ''] = line
          .split(',')
          .map((item) => item.trim());
        if (!code || !name) {
          throw new Error(`Dòng ${idx + 1}: thiếu mã nhân viên hoặc họ tên.`);
        }
        const normalizedType = (typeRaw || 'hourly').toLowerCase();
        if (normalizedType !== 'hourly' && normalizedType !== 'monthly') {
          throw new Error(`Dòng ${idx + 1} (${code}): loại lương phải là hourly hoặc monthly.`);
        }
        const payrollType: PayrollType = normalizedType;
        const rate = Number(rateRaw.replace(/[^0-9]/g, '')) || 0;
        if (!rateRaw || rate <= 0) {
          throw new Error(`Dòng ${idx + 1} (${code}): thiếu hoặc sai mức lương (> 0).`);
        }
        return {
          employeeCode: code,
          fullName: name,
          role: roleRaw.toLowerCase() === 'admin' ? ('admin' as const) : ('employee' as const),
          payrollType,
          hourlyRate: payrollType === 'hourly' ? rate : 0,
          monthlySalary: payrollType === 'monthly' ? rate : 0,
          effectiveDate: new Date().toISOString().slice(0, 10),
          authMode: 'google_activation' as const,
        };
      });

      const result = await bulkProvisionStaff(payload);
      const mapped = result.created.map((item) => mapDbProfileToUser(item.profile, settings.storeName));
      onUpdateStaff((prev) => [...prev, ...mapped]);
      const credentials = result.created
        .filter((item) => Boolean(item.temporaryPassword))
        .map((item) => `${item.employeeCode},${item.temporaryPassword}`)
        .join('\n');
      if (credentials && navigator.clipboard) {
        await navigator.clipboard.writeText(credentials).catch(() => undefined);
      }
      onSaved(
        result.failed.length
          ? `Đã tạo ${result.created.length} hồ sơ, lỗi ${result.failed.length}. Vào Liên kết Google để cấp link kích hoạt.`
          : `Đã tạo ${result.created.length} hồ sơ (không mật khẩu). Vào Liên kết Google để cấp link kích hoạt.`,
      );
      setBulkStaffModal(false);
      setBulkStaffText('');
    } catch (err: unknown) {
      onSaved('Lỗi import hồ sơ: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setBulkStaffLoading(false);
    }
  };

  const handleAddNewStaff = (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newCode.trim()) return;
    const newMember: UserProfile = {
      id: 'user-' + Date.now(),
      employeeCode: newCode.toUpperCase(),
      name: newName,
      initials: newName.slice(0, 2).toUpperCase(),
      email: '',
      phone: '0900000000',
      role: newRole,
      payrollType: newType,
      hourlyRate: newType === 'hourly' ? newRate : 0,
      monthlySalary: newType === 'monthly' ? newRate : 0,
      allowance: 0,
      effectiveDate: new Date().toISOString().slice(0, 10),
      locationName: 'Meehoasg - Bình Thạnh',
      approvedManagerEmail:
        newRole === 'admin' && newApprovedManagerEmail.trim()
          ? newApprovedManagerEmail.trim().toLowerCase()
          : null,
    };
    if (onAddNewStaff) {
      onAddNewStaff(newMember);
    } else {
      onUpdateStaff((prev) => [...prev, newMember]);
      onSaved('Đã thêm hồ sơ nhân viên mới');
    }
    setAddStaffModal(false);
    setNewName('');
    setNewCode('');
    setNewApprovedManagerEmail('');
  };

  const activeLinkByProfileId = useMemo(
    () => new Map(googleState.activeLinks.map((l) => [l.profile_id, l])),
    [googleState.activeLinks],
  );
  const pendingReqByProfileId = useMemo(
    () => new Map(googleState.pendingRequests.map((r) => [r.profile_id, r])),
    [googleState.pendingRequests],
  );

  return (
    <>
      <div className="mb-5 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setSection('salary')}
          className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
            section === 'salary'
              ? 'bg-primary text-primary-foreground shadow-xs'
              : 'border bg-card text-muted-foreground hover:bg-muted'
          }`}
        >
          Hồ sơ lương nhân viên
        </button>
        <button
          type="button"
          onClick={() => {
            setSection('google');
            void refreshGoogleAdminState();
          }}
          className={`flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition ${
            section === 'google'
              ? 'bg-primary text-primary-foreground shadow-xs'
              : 'border bg-card text-muted-foreground hover:bg-muted'
          }`}
        >
          <span>Liên kết Google &amp; Kích hoạt</span>
          {googleState.pendingRequests.length > 0 && (
            <span className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
              {googleState.pendingRequests.length}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setSection('multipliers')}
          className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
            section === 'multipliers'
              ? 'bg-primary text-primary-foreground shadow-xs'
              : 'border bg-card text-muted-foreground hover:bg-muted'
          }`}
        >
          Nhân lương theo ngày
        </button>
        <button
          type="button"
          onClick={() => setSection('rules')}
          className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
            section === 'rules'
              ? 'bg-primary text-primary-foreground shadow-xs'
              : 'border bg-card text-muted-foreground hover:bg-muted'
          }`}
        >
          Quy tắc chấm công &amp; GPS
        </button>
        <button
          type="button"
          onClick={() => setSection('history')}
          className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
            section === 'history'
              ? 'bg-primary text-primary-foreground shadow-xs'
              : 'border bg-card text-muted-foreground hover:bg-muted'
          }`}
        >
          Lịch sử thay đổi lương
        </button>
      </div>

      {section === 'google' && (
        <div className="space-y-4">
          <div className="rounded-[24px] border bg-card p-5 shadow-2xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="eyebrow">Kích hoạt bằng link riêng · Chủ tiệm duyệt 1 lần</p>
                <h3 className="mt-1 text-base font-bold text-foreground">
                  Quản lý liên kết Google &amp; Thu hồi quyền
                </h3>
              </div>
              <button
                type="button"
                disabled={googleBusy}
                onClick={() => void refreshGoogleAdminState()}
                className="flex items-center gap-1.5 rounded-xl border bg-background px-3 py-1.5 text-xs font-bold hover:bg-muted disabled:opacity-50"
              >
                <RefreshCw className="size-3.5" />
                Làm mới
              </button>
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              Quản lý tạo link ngẫu nhiên dùng 1 lần và tự gửi riêng cho từng nhân viên. Nhân viên mở link chọn Gmail chỉ tạo yêu cầu chờ; Chủ tiệm kiểm đúng người ngoài hệ thống rồi bấm duyệt 1 lần. Chủ tiệm và Quản lý đăng nhập riêng qua Cloudflare Access.
            </p>
            {googleError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800">
                {googleError}
              </div>
            )}
            {latestIssuedLink && (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-emerald-950">
                    Link kích hoạt riêng cho {latestIssuedLink.employeeCode} (hết hạn {formatDateTimeVi(latestIssuedLink.expiresAt)})
                  </p>
                  <button
                    type="button"
                    onClick={() => setLatestIssuedLink(null)}
                    aria-label="Đóng khung link"
                    className="rounded-full p-1 text-emerald-900 hover:bg-emerald-200/60"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="flex-1 min-w-[200px] truncate rounded-xl border border-emerald-200 bg-white px-3 py-2 text-[11px] font-mono text-emerald-950">
                    {latestIssuedLink.activationUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      if (navigator.clipboard) {
                        void navigator.clipboard.writeText(latestIssuedLink.activationUrl).then(() => {
                          setCopiedLink(true);
                        });
                      }
                    }}
                    className="flex items-center gap-1.5 rounded-xl bg-emerald-800 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-900"
                  >
                    {copiedLink ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                    {copiedLink ? 'Đã sao chép' : 'Copy link'}
                  </button>
                </div>
                <p className="text-[11px] text-emerald-900">
                  Gửi riêng cho đúng nhân viên (ứng dụng không tự gửi). Link chỉ dùng 1 lần và không cấp quyền quản lý.
                </p>
              </div>
            )}
          </div>

          <section className="overflow-hidden rounded-[24px] border bg-card shadow-2xs">
            <div className="border-b px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-foreground">
                  Yêu cầu chờ chủ tiệm xác nhận 1 lần ({googleState.pendingRequests.length})
                </h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Kiểm tra đúng họ tên, mã nhân viên và Gmail đã xác minh từ Google trước khi bấm duyệt.
                </p>
              </div>
            </div>
            {googleState.pendingRequests.length === 0 ? (
              <p className="p-5 text-xs text-muted-foreground">
                Hiện không có yêu cầu liên kết Google nào đang chờ duyệt.
              </p>
            ) : (
              <div>
                {googleState.pendingRequests.map((req, idx) => {
                  const targetName = staffNameById.get(req.profile_id) || req.profile_id;
                  return (
                    <div
                      key={req.id}
                      className={`flex flex-wrap items-center justify-between gap-3 px-5 py-4 ${
                        idx ? 'border-t' : ''
                      }`}
                    >
                      <div>
                        <p className="text-sm font-bold text-foreground">{targetName}</p>
                        <p className="mt-0.5 text-xs text-emerald-900 font-semibold">
                          Gmail Google đã xác minh: {req.google_email}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          Gửi lúc {formatDateTimeVi(req.requested_at)}
                        </p>
                      </div>
                      {isOwner ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={googleBusy}
                            onClick={() => void handleApproveGoogleRequest(req.id)}
                            className="flex items-center gap-1 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                          >
                            <Check className="size-3.5" />
                            Duyệt liên kết
                          </button>
                          <button
                            type="button"
                            disabled={googleBusy}
                            onClick={() => void handleRejectGoogleRequest(req.id)}
                            className="flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                          >
                            <X className="size-3.5" />
                            Từ chối
                          </button>
                        </div>
                      ) : (
                        <span className="rounded-xl border bg-muted px-3 py-1.5 text-[11px] font-semibold text-muted-foreground">
                          Chỉ Chủ tiệm được duyệt
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="overflow-hidden rounded-[24px] border bg-card shadow-2xs">
            <div className="border-b px-5 py-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-foreground">
                  Trạng thái Google từng nhân sự ({staff.length})
                </h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Giữ nguyên UUID, ca làm, bảng lương và lịch sử chấm công khi liên kết hoặc đổi Gmail.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddStaffModal(true)}
                className="flex items-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95"
              >
                <Plus className="size-3.5" />
                Thêm nhân viên
              </button>
            </div>
            <div>
              {staff.map((member, idx) => {
                const activeLink = activeLinkByProfileId.get(member.id);
                const pendingReq = pendingReqByProfileId.get(member.id);
                const isMgrMember = member.role === 'owner' || member.role === 'admin';
                return (
                  <div
                    key={member.id}
                    className={`flex flex-wrap items-center justify-between gap-3 px-5 py-4 ${
                      idx ? 'border-t' : ''
                    }`}
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-foreground">
                          {member.name} ({member.employeeCode})
                        </p>
                        <span className="rounded-md bg-secondary px-1.5 py-0.5 text-[10px] font-bold uppercase text-primary">
                          {member.role}
                        </span>
                      </div>
                      {isMgrMember ? (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Vào qua cổng quản lý (Cloudflare Access)
                          {member.approvedManagerEmail
                            ? ` · Email duyệt: ${member.approvedManagerEmail}`
                            : ' · Chưa gán email Access'}
                        </p>
                      ) : member.googleEmail ? (
                        <p className="mt-1 text-xs font-semibold text-emerald-800">
                          Đã liên kết Google: {member.googleEmail}
                        </p>
                      ) : pendingReq ? (
                        <p className="mt-1 text-xs font-semibold text-amber-800">
                          Đang chờ chủ tiệm duyệt: {pendingReq.google_email}
                        </p>
                      ) : activeLink ? (
                        <p className="mt-1 text-xs font-semibold text-blue-800">
                          Link kích hoạt đang mở · hết hạn {formatDateTimeVi(activeLink.expires_at)}
                        </p>
                      ) : (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Chưa liên kết Google · cần cấp link kích hoạt riêng
                        </p>
                      )}
                    </div>

                    {member.role === 'employee' ? (
                      <div className="flex flex-wrap items-center gap-2">
                        {!member.googleEmail && (
                          <button
                            type="button"
                            disabled={googleBusy}
                            onClick={() => void handleCreateActivationLink(member)}
                            className="flex items-center gap-1 rounded-xl bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground hover:opacity-95 disabled:opacity-50"
                          >
                            <Link2 className="size-3.5" />
                            {activeLink ? 'Cấp lại link' : 'Tạo link kích hoạt'}
                          </button>
                        )}
                        {activeLink && (
                          <button
                            type="button"
                            disabled={googleBusy}
                            onClick={() => void handleCancelActivationLink(member)}
                            className="flex items-center gap-1 rounded-xl border bg-background px-3 py-1.5 text-xs font-bold hover:bg-muted disabled:opacity-50"
                          >
                            <Ban className="size-3.5" />
                            Hủy link
                          </button>
                        )}
                        {isOwner && member.googleEmail && (
                          <button
                            type="button"
                            disabled={googleBusy}
                            onClick={() => void handleUnlinkGoogle(member)}
                            className="flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-50"
                          >
                            <RefreshCw className="size-3.5" />
                            Đổi Gmail
                          </button>
                        )}
                        {isOwner && (
                          <button
                            type="button"
                            disabled={googleBusy}
                            onClick={() => {
                              if (
                                confirm(
                                  `Thu hồi quyền và khóa tài khoản của ${member.name} (${member.employeeCode})? Phiên đang mở sẽ bị ngắt ngay lập tức.`,
                                )
                              ) {
                                void handleRevokeStaff(member);
                              }
                            }}
                            className="flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                          >
                            <UserX className="size-3.5" />
                            Thu hồi quyền
                          </button>
                        )}
                      </div>
                    ) : (
                      isOwner &&
                      member.role === 'admin' && (
                        <button
                          type="button"
                          disabled={googleBusy}
                          onClick={() => {
                            if (
                              confirm(
                                `Thu hồi quyền quản lý của ${member.name} (${member.employeeCode})?`,
                              )
                            ) {
                              void handleRevokeStaff(member);
                            }
                          }}
                          className="flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                        >
                          <UserX className="size-3.5" />
                          Thu hồi admin
                        </button>
                      )
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="overflow-hidden rounded-[24px] border bg-card shadow-2xs">
            <div className="border-b px-5 py-4">
              <h3 className="text-sm font-bold text-foreground">
                Lịch sử liên kết &amp; thu hồi Google ({googleState.histories.length})
              </h3>
            </div>
            {googleState.histories.length === 0 ? (
              <p className="p-5 text-xs text-muted-foreground">Chưa có lịch sử thao tác.</p>
            ) : (
              <div>
                {googleState.histories.slice(0, 20).map((h, idx) => (
                  <div
                    key={h.id}
                    className={`flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs ${
                      idx ? 'border-t' : ''
                    }`}
                  >
                    <div>
                      <p className="font-bold text-foreground">
                        {staffNameById.get(h.profile_id) || h.profile_id} ·{' '}
                        <span className="text-primary">{h.action}</span>
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {h.old_google_email ? `${h.old_google_email} → ` : ''}
                        {h.new_google_email || (h.old_google_email ? 'đã gỡ' : '')}
                        {h.reason ? ` · ${h.reason}` : ''}
                      </p>
                    </div>
                    <span className="text-[11px] font-semibold text-muted-foreground">
                      {formatDateTimeVi(h.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {section === 'salary' && (
        <>
          <div className="mb-3 flex items-center justify-between">
            <p className="text-xs font-semibold text-muted-foreground">
              Mức lương áp dụng theo ngày hiệu lực
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setBulkStaffModal(true)}
                className="flex items-center gap-1.5 rounded-xl border bg-background px-3 py-1.5 text-xs font-bold hover:bg-muted"
              >
                <FileSpreadsheet className="size-3.5" />
                Import tài khoản CSV
              </button>
              <button
                type="button"
                onClick={() => setAddStaffModal(true)}
                className="flex items-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95"
              >
                <Plus className="size-3.5" />
                Thêm nhân viên
              </button>
            </div>
          </div>

          <div className="overflow-hidden rounded-[24px] border bg-card shadow-2xs">
            {staff.map((profile, i) => (
              <button
                key={profile.id}
                type="button"
                aria-label={`Chỉnh sửa lương của ${profile.name}`}
                onClick={() => setEditingStaff({ ...profile })}
                className={`flex w-full items-center justify-between p-4 text-left transition hover:bg-muted/30 ${
                  i ? 'border-t' : ''
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary text-xs font-bold text-primary">
                    {profile.initials}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="font-bold text-sm text-foreground">
                        {profile.name}
                      </p>
                      <span className="rounded-md bg-secondary px-1.5 py-0.5 text-[10px] font-bold text-primary">
                        {profile.employeeCode} ·{' '}
                        {profile.payrollType === 'hourly'
                          ? 'Theo giờ'
                          : 'Lương tháng'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Áp dụng từ {profile.effectiveDate}
                      {profile.allowance
                        ? ` · Phụ cấp ${formatMoney(profile.allowance)}`
                        : ''}
                    </p>
                  </div>
                </div>

                <div className="text-right">
                  <p className="font-bold text-sm text-foreground">
                    {formatMoney(
                      profile.payrollType === 'hourly'
                        ? profile.hourlyRate
                        : profile.monthlySalary,
                    )}
                    {profile.payrollType === 'hourly' && (
                      <span className="text-xs font-normal text-muted-foreground">
                        /h
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 flex items-center justify-end gap-1 text-[11px] font-semibold text-primary">
                    <Pencil className="size-3" />
                    Chỉnh sửa
                  </p>
                </div>
              </button>
            ))}
          </div>
        </>
      )}

      {section === 'multipliers' && (
        <div className="space-y-4">
          {!isOwner && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-950">
              <p className="font-bold">Chế độ chỉ xem (không phải Chủ tiệm)</p>
              <p className="mt-0.5 text-amber-900">
                Tài khoản hiện tại ({activeUser.role.toUpperCase()}) chỉ xem được danh sách ngày và lịch sử. Chỉ Chủ tiệm (Owner) mới được thêm, sửa hoặc đưa hệ số ngày về 1×.
              </p>
            </div>
          )}

          {isOwner && (
            <form
              onSubmit={(e) => void handleSaveDmSubmit(e)}
              className="rounded-[24px] border bg-card p-4 sm:p-5 shadow-2xs space-y-4"
            >
              <div>
                <p className="eyebrow">Áp dụng cho giờ công trong ca · Chỉ Chủ tiệm</p>
                <h3 className="mt-1 text-base font-bold text-foreground">
                  Cài đặt hệ số nhân lương theo ngày
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Ngày không cài tính <strong>1×</strong>. Cài đặt lên ngày đã có sẽ{' '}
                  <strong>ghi đè (không nhân chồng)</strong>. Ca qua nửa đêm tự tách phần giờ theo từng ngày Việt Nam (UTC+7). Không tính lại kỳ lương đã khóa.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDmDateMode('single');
                    setDmError('');
                  }}
                  className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                    dmDateMode === 'single'
                      ? 'bg-emerald-700 text-white'
                      : 'border bg-background text-muted-foreground hover:bg-muted'
                  }`}
                >
                  Chọn 1 hoặc nhiều ngày lẻ
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDmDateMode('range');
                    setDmError('');
                  }}
                  className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                    dmDateMode === 'range'
                      ? 'bg-emerald-700 text-white'
                      : 'border bg-background text-muted-foreground hover:bg-muted'
                  }`}
                >
                  Chọn khoảng ngày (Từ → Đến)
                </button>
              </div>

              {dmDateMode === 'single' ? (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="block flex-1 min-w-[180px] text-xs font-bold text-foreground">
                      <span>Chọn ngày áp dụng:</span>
                      <input
                        type="date"
                        value={dmPickDate}
                        onChange={(e) => setDmPickDate(e.target.value)}
                        className="mt-1 h-10 w-full rounded-xl border bg-background px-3 text-xs font-semibold outline-none focus:ring-2 focus:ring-primary/25"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={handleAddSingleDmDate}
                      className="flex h-10 items-center gap-1 rounded-xl border bg-background px-3.5 text-xs font-bold hover:bg-muted transition"
                    >
                      <Plus className="size-3.5" />
                      Thêm vào danh sách
                    </button>
                  </div>

                  {dmSelectedDates.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {dmSelectedDates.map((d) => (
                        <span
                          key={d}
                          className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-900"
                        >
                          {d.slice(8, 10)}/{d.slice(5, 7)}/{d.slice(0, 4)}
                          <button
                            type="button"
                            aria-label={`Bỏ ngày ${d}`}
                            onClick={() =>
                              setDmSelectedDates((prev) => prev.filter((item) => item !== d))
                            }
                            className="rounded-full p-0.5 hover:bg-emerald-200/70"
                          >
                            <X className="size-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-bold text-foreground">
                    <span>Từ ngày:</span>
                    <input
                      type="date"
                      value={dmRangeStart}
                      onChange={(e) => setDmRangeStart(e.target.value)}
                      className="mt-1 h-10 w-full rounded-xl border bg-background px-3 text-xs font-semibold outline-none focus:ring-2 focus:ring-primary/25"
                    />
                  </label>
                  <label className="block text-xs font-bold text-foreground">
                    <span>Đến ngày:</span>
                    <input
                      type="date"
                      value={dmRangeEnd}
                      onChange={(e) => setDmRangeEnd(e.target.value)}
                      className="mt-1 h-10 w-full rounded-xl border bg-background px-3 text-xs font-semibold outline-none focus:ring-2 focus:ring-primary/25"
                    />
                  </label>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-foreground">
                    <span>Hệ số nhân (ví dụ 1,5 hoặc 2):</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={dmMultiplierText}
                      onChange={(e) => setDmMultiplierText(e.target.value)}
                      placeholder="1,5 hoặc 2"
                      className="mt-1 h-10 w-full rounded-xl border bg-background px-3 text-xs font-bold outline-none focus:ring-2 focus:ring-primary/25"
                    />
                  </label>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {['1,5', '2', '3'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setDmMultiplierText(preset)}
                        className="rounded-lg border bg-muted/50 px-2.5 py-1 text-[11px] font-bold hover:bg-muted"
                      >
                        {preset}×
                      </button>
                    ))}
                  </div>
                </div>

                <label className="block text-xs font-bold text-foreground">
                  <span>Tên / lý do (tùy chọn):</span>
                  <input
                    type="text"
                    value={dmLabel}
                    onChange={(e) => setDmLabel(e.target.value)}
                    placeholder="VD: Ngày đặc biệt 2×, Cuối tuần, Lễ 2/9"
                    className="mt-1 h-10 w-full rounded-xl border bg-background px-3 text-xs font-normal outline-none focus:ring-2 focus:ring-primary/25"
                  />
                </label>
              </div>

              {dmError && (
                <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
                  {dmError}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <p className="text-[11px] text-muted-foreground">
                  {previewTargetDates.length > 0
                    ? `Sẽ áp dụng cho ${previewTargetDates.length} ngày: ${previewTargetDates
                        .slice(0, 4)
                        .map((d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`)
                        .join(', ')}${previewTargetDates.length > 4 ? '…' : ''}`
                    : 'Chưa chọn ngày hợp lệ.'}
                </p>
                <button
                  type="submit"
                  disabled={dmBusy || previewTargetDates.length === 0}
                  className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95 disabled:opacity-50 transition"
                >
                  <Save className="size-3.5" />
                  {dmBusy ? 'Đang lưu...' : 'Lưu hệ số ngày'}
                </button>
              </div>
            </form>
          )}

          <section className="overflow-hidden rounded-[24px] border bg-card shadow-2xs">
            <div className="border-b px-5 py-4">
              <h3 className="text-sm font-bold text-foreground">
                Các ngày đang bật hệ số nhân ({activeDayMultipliers.length})
              </h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Tự động áp dụng cho cả ca đã xếp trước và ca mới xếp trong ngày được chọn.
              </p>
            </div>
            {activeDayMultipliers.length === 0 ? (
              <p className="p-5 text-xs text-muted-foreground">
                Chưa có ngày nào bật hệ số khác 1×. Tất cả ngày đang tính theo mức chuẩn 1×.
              </p>
            ) : (
              <div>
                {activeDayMultipliers.map((dm, idx) => (
                  <div
                    key={dm.work_date}
                    className={`flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 ${
                      idx ? 'border-t' : ''
                    }`}
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm text-foreground">
                          {dm.work_date.slice(8, 10)}/{dm.work_date.slice(5, 7)}/{dm.work_date.slice(0, 4)}
                        </span>
                        <span className="rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-900">
                          {formatMultiplierVi(Number(dm.multiplier))}
                        </span>
                        {dm.label && (
                          <span className="text-xs font-semibold text-muted-foreground">
                            · {dm.label}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        Ngày ISO: {dm.work_date} · Cập nhật: {formatDateTimeVi(dm.updated_at)}
                      </p>
                    </div>
                    {isOwner && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setDmDateMode('single');
                            setDmSelectedDates([]);
                            setDmPickDate(dm.work_date);
                            setDmMultiplierText(String(dm.multiplier).replace('.', ','));
                            setDmLabel(dm.label || '');
                            setDmError('');
                          }}
                          className="rounded-xl border bg-background px-3 py-1.5 text-xs font-bold hover:bg-muted transition"
                        >
                          Sửa
                        </button>
                        <button
                          type="button"
                          disabled={dmBusy}
                          onClick={() => void handleRemoveDm(dm.work_date)}
                          className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-50 transition"
                        >
                          Đưa về 1×
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="overflow-hidden rounded-[24px] border bg-card shadow-2xs">
            <div className="border-b px-5 py-4">
              <h3 className="text-sm font-bold text-foreground">
                Lịch sử thay đổi hệ số ngày ({dayMultiplierHistories.length})
              </h3>
            </div>
            {dayMultiplierHistories.length === 0 ? (
              <p className="p-5 text-xs text-muted-foreground">
                Chưa có lịch sử thay đổi hệ số theo ngày.
              </p>
            ) : (
              <div>
                {dayMultiplierHistories.slice(0, 20).map((h, idx) => (
                  <div
                    key={h.id}
                    className={`flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs ${
                      idx ? 'border-t' : ''
                    }`}
                  >
                    <div>
                      <p className="font-bold text-foreground">
                        {h.work_date.slice(8, 10)}/{h.work_date.slice(5, 7)}/{h.work_date.slice(0, 4)} ·{' '}
                        <span className="text-primary">
                          {h.action === 'set'
                            ? 'Cài mới'
                            : h.action === 'update'
                              ? 'Cập nhật'
                              : 'Đưa về 1×'}
                        </span>
                        : {h.old_multiplier != null ? formatMultiplierVi(Number(h.old_multiplier)) : '1×'} →{' '}
                        {h.new_multiplier != null ? formatMultiplierVi(Number(h.new_multiplier)) : '1×'}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {(h.new_label || h.old_label) ? `${h.new_label || h.old_label} · ` : ''}
                        Người đổi:{' '}
                        {h.changed_by ? staffNameById.get(h.changed_by) || 'Chủ tiệm' : 'Chủ tiệm'}
                      </p>
                    </div>
                    <span className="text-[11px] font-semibold text-muted-foreground">
                      {formatDateTimeVi(h.changed_at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {section === 'rules' && (
        <div className="space-y-3">
          <div className="rounded-2xl border bg-card p-4 sm:p-5 flex items-center justify-between">
            <div>
              <p className="font-bold text-sm">
                Thời gian ân hạn đi trễ (Grace period)
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Khoảng phút đến trễ vẫn được chấp nhận mà không tính vi phạm.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5">
                <input
                  type="number"
                  min="0"
                  max="30"
                  value={settings.graceMinutes}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      graceMinutes: Number(e.target.value),
                    })
                  }
                  className="h-10 w-16 rounded-xl border bg-background text-center font-bold text-sm"
                />
                <span className="text-xs font-bold">phút</span>
              </label>
            </div>
          </div>

          <div className="rounded-2xl border bg-card p-4 sm:p-5 flex items-center justify-between">
            <div>
              <p className="font-bold text-sm">Bán kính Geofence cửa hàng</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Khoảng cách tối đa (mét) tính từ tọa độ shop ({settings.lat},{' '}
                {settings.lng}).
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5">
                <input
                  type="number"
                  min="30"
                  max="1000"
                  value={settings.radius}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      radius: Number(e.target.value),
                    })
                  }
                  className="h-10 w-20 rounded-xl border bg-background text-center font-bold text-sm"
                />
                <span className="text-xs font-bold">mét</span>
              </label>
            </div>
          </div>

          <div className="rounded-2xl border bg-card p-4 sm:p-5 flex items-center justify-between">
            <div>
              <p className="font-bold text-sm">Làm tròn giờ công</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Quy tắc làm tròn sau khi đủ check-in và check-out.
              </p>
            </div>
            <label className="block">
              <span className="sr-only">Làm tròn giờ công</span>
              <select
                value={settings.roundingMinutes}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    roundingMinutes: Number(e.target.value),
                  })
                }
                className="h-10 rounded-xl border bg-background px-3 text-xs font-bold"
              >
                <option value="0">Không làm tròn (từng phút)</option>
                <option value="5">Làm tròn 5 phút</option>
                <option value="15">Làm tròn 15 phút</option>
              </select>
            </label>
          </div>

          <div className="rounded-2xl border bg-card p-4 sm:p-5 flex items-center justify-between">
            <div>
              <p className="font-bold text-sm">Tăng ca (OT) cần Admin duyệt</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Checkout muộn không tự động cộng vào giờ công tính lương.
              </p>
            </div>
            <Switch
              checked={settings.requireOtApproval}
              onCheckedChange={(c) =>
                onUpdateSettings({ ...settings, requireOtApproval: c })
              }
            />
          </div>

          <div className="rounded-2xl border bg-card p-4 sm:p-5 flex items-center justify-between">
            <div>
              <p className="font-bold text-sm">
                Giữ công khi thiếu check-in/out
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Ca thiếu punch được chuyển sang Pending chờ giải trình.
              </p>
            </div>
            <Switch
              checked={settings.holdIncomplete}
              onCheckedChange={(c) =>
                onUpdateSettings({ ...settings, holdIncomplete: c })
              }
            />
          </div>

          <button
            type="button"
            onClick={() => onSaved('Đã lưu quy tắc chấm công & Geofence')}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-primary px-5 py-3.5 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95"
          >
            <Save className="size-4" />
            Lưu thiết lập quy tắc
          </button>
        </div>
      )}

      
        {/* Khởi tạo & Dọn sạch dữ liệu */}
        <section className="rounded-3xl border bg-card p-6 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <p className="font-bold text-foreground text-sm">Khởi tạo & Dọn dẹp dữ liệu</p>
              <p className="text-xs text-muted-foreground mt-1">
                Xóa sạch các ca làm việc, giải trình và lịch sử lương mẫu để bắt đầu vận hành chính thức từ đầu.
              </p>
            </div>
            {onResetDemoData && (
              <button
                type="button"
                onClick={() => {
                  if (confirm('Bạn có chắc muốn xóa sạch toàn bộ dữ liệu mẫu (lịch tuần, đơn duyệt) để đưa bảng về trống?')) {
                    onResetDemoData();
                  }
                }}
                className="rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs font-semibold text-destructive hover:bg-destructive/20 transition-colors shrink-0"
              >
                Dọn sạch dữ liệu mẫu
              </button>
            )}
          </div>
        </section>

        {section === 'history' && (
        <div className="overflow-hidden rounded-[24px] border bg-card shadow-2xs">
          <div className="p-4 border-b">
            <h3 className="font-bold text-sm">
              Nhật ký thay đổi mức lương có hiệu lực
            </h3>
          </div>
          {wageHistories.map((wh, idx) => (
            <div
              key={wh.id}
              className={`p-4 flex items-center justify-between ${idx ? 'border-t' : ''}`}
            >
              <div>
                <p className="font-bold text-sm text-foreground">
                  {wh.employeeName}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {wh.note} · Hiệu lực từ {wh.effectiveDate}
                </p>
              </div>
              <div className="text-right">
                <span className="font-bold text-sm text-primary">
                  {formatMoney(wh.rate)}
                </span>
                <p className="text-[10px] text-muted-foreground">
                  Ghi nhận: {wh.createdAt}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}

      {editingStaff && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4 backdrop-blur-xs">
          <button
            type="button"
            aria-label="Đóng nền"
            onClick={() => setEditingStaff(null)}
            className="fixed inset-0 -z-10 h-full w-full cursor-default border-0 bg-transparent p-0"
          />
          <section
            aria-label="Thiết lập lương nhân viên"
            className="w-full max-w-md rounded-t-[28px] bg-card p-6 shadow-2xl sm:rounded-[28px]"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="eyebrow">Hồ sơ nhân viên</p>
                <h2 className="mt-1 text-xl font-bold">
                  {editingStaff.name} ({editingStaff.employeeCode})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setEditingStaff(null)}
                aria-label="Đóng bảng sửa lương"
                className="grid size-9 place-items-center rounded-full bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <label className="block text-xs font-bold text-muted-foreground">
                <span>Hình thức lương</span>
                <select
                  value={editingStaff.payrollType}
                  onChange={(e) =>
                    setEditingStaff({
                      ...editingStaff,
                      payrollType: e.target.value as PayrollType,
                    })
                  }
                  className="mt-1 h-11 w-full rounded-xl border bg-background px-3 text-sm font-bold"
                >
                  <option value="hourly">Theo giờ (Hourly)</option>
                  <option value="monthly">Lương tháng cố định (Monthly)</option>
                </select>
              </label>

              <label className="block text-xs font-bold text-muted-foreground">
                <span>
                  {editingStaff.payrollType === 'hourly'
                    ? 'Đơn giá mỗi giờ (VND)'
                    : 'Lương tháng chuẩn (VND)'}
                </span>
                <input
                  type="number"
                  value={
                    editingStaff.payrollType === 'hourly'
                      ? editingStaff.hourlyRate
                      : editingStaff.monthlySalary
                  }
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (editingStaff.payrollType === 'hourly') {
                      setEditingStaff({ ...editingStaff, hourlyRate: val });
                    } else {
                      setEditingStaff({ ...editingStaff, monthlySalary: val });
                    }
                  }}
                  className="mt-1 h-11 w-full rounded-xl border bg-background px-3 text-sm font-bold"
                />
              </label>

              <label className="block text-xs font-bold text-muted-foreground">
                <span>Phụ cấp cố định (VND)</span>
                <input
                  type="number"
                  value={editingStaff.allowance}
                  onChange={(e) =>
                    setEditingStaff({
                      ...editingStaff,
                      allowance: Number(e.target.value),
                    })
                  }
                  className="mt-1 h-11 w-full rounded-xl border bg-background px-3 text-sm font-bold"
                />
              </label>

              <label className="block text-xs font-bold text-muted-foreground">
                <span>Ngày bắt đầu áp dụng</span>
                <input
                  type="date"
                  value={editingStaff.effectiveDate}
                  onChange={(e) =>
                    setEditingStaff({
                      ...editingStaff,
                      effectiveDate: e.target.value,
                    })
                  }
                  className="mt-1 h-11 w-full rounded-xl border bg-background px-3 text-sm font-bold"
                />
              </label>
            </div>

            <div className="mt-5 grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setEditingStaff(null);
                  setSection('google');
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl border bg-background px-4 py-3 text-xs font-bold hover:bg-muted"
              >
                <Link2 className="size-4" />
                Quản lý liên kết Google
              </button>
              <button
                type="button"
                onClick={handleSaveStaffEdit}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95"
              >
                <Save className="size-4" />
                Lưu thay đổi mức lương
              </button>
            </div>
          </section>
        </div>
      )}

      {bulkStaffModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4 backdrop-blur-xs">
          <button
            type="button"
            aria-label="Đóng nền"
            onClick={() => setBulkStaffModal(false)}
            className="fixed inset-0 -z-10 h-full w-full cursor-default border-0 bg-transparent p-0"
          />
          <section className="w-full max-w-lg rounded-t-[28px] bg-card p-6 shadow-2xl sm:rounded-[28px]">
            <div className="flex items-start justify-between">
              <div>
                <p className="eyebrow">Tạo hồ sơ hàng loạt</p>
                <h2 className="mt-1 text-xl font-bold">Import nhân viên từ CSV</h2>
              </div>
              <button type="button" onClick={() => setBulkStaffModal(false)} className="grid size-9 place-items-center rounded-full bg-muted">
                <X className="size-4" />
              </button>
            </div>
            <p className="mt-3 text-xs leading-5 text-muted-foreground">
              Mỗi dòng: Mã NV, Họ tên, role, loại lương, mức lương. Tạo hồ sơ không mật khẩu — sau khi tạo, cấp link kích hoạt riêng cho từng nhân viên. Ví dụ: NV02, Nga, employee, hourly, 25000
            </p>
            <textarea
              rows={8}
              value={bulkStaffText}
              onChange={(e) => setBulkStaffText(e.target.value)}
              placeholder="NV02, Nga, employee, hourly, 25000&#10;NV03, Tiên, employee, monthly, 8000000"
              className="mt-3 w-full rounded-xl border bg-background p-3 font-mono text-xs outline-none focus:ring-2 focus:ring-primary/25"
            />
            <button
              type="button"
              onClick={() => void handleBulkStaffImport()}
              disabled={bulkStaffLoading || !bulkStaffText.trim()}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-xs font-bold text-primary-foreground disabled:opacity-50"
            >
              <Users className="size-4" />
              {bulkStaffLoading ? 'Đang tạo hồ sơ...' : 'Tạo toàn bộ hồ sơ (không mật khẩu)'}
            </button>
          </section>
        </div>
      )}

      {addStaffModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4 backdrop-blur-xs">
          <button
            type="button"
            aria-label="Đóng nền"
            onClick={() => setAddStaffModal(false)}
            className="fixed inset-0 -z-10 h-full w-full cursor-default border-0 bg-transparent p-0"
          />
          <section
            aria-label="Thêm hồ sơ nhân viên mới"
            className="w-full max-w-md rounded-t-[28px] bg-card p-6 shadow-2xl sm:rounded-[28px]"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="eyebrow">Quản lý nhân sự</p>
                <h2 className="mt-1 text-xl font-bold">Thêm nhân viên mới</h2>
              </div>
              <button
                type="button"
                onClick={() => setAddStaffModal(false)}
                aria-label="Đóng"
                className="grid size-9 place-items-center rounded-full bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>

            <form onSubmit={handleAddNewStaff} className="mt-4 space-y-3">
              <p className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] leading-4 text-emerald-950">
                Hồ sơ tạo mới không cần mật khẩu. Với nhân viên, tạo xong hãy bấm <strong>Tạo link kích hoạt</strong> gửi riêng cho đúng người.
              </p>

              <label className="block text-xs font-bold text-muted-foreground">
                <span>Họ tên nhân viên</span>
                <input
                  required
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Ví dụ: Lê Minh Anh"
                  className="mt-1 h-11 w-full rounded-xl border bg-background px-3 text-sm font-bold"
                />
              </label>

              <label className="block text-xs font-bold text-muted-foreground">
                <span>Mã nhân viên</span>
                <input
                  required
                  type="text"
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  placeholder="Ví dụ: NV05"
                  className="mt-1 h-11 w-full rounded-xl border bg-background px-3 text-sm font-bold"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block text-xs font-bold text-muted-foreground">
                  <span>Phân quyền</span>
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as Role)}
                    className="mt-1 h-11 w-full rounded-xl border bg-background px-3 text-xs font-bold"
                  >
                    <option value="employee">Nhân viên</option>
                    {isOwner && <option value="admin">Quản lý (Admin)</option>}
                  </select>
                </label>
                <label className="block text-xs font-bold text-muted-foreground">
                  <span>Loại lương</span>
                  <select
                    value={newType}
                    onChange={(e) => setNewType(e.target.value as PayrollType)}
                    className="mt-1 h-11 w-full rounded-xl border bg-background px-3 text-xs font-bold"
                  >
                    <option value="hourly">Theo giờ</option>
                    <option value="monthly">Lương tháng</option>
                  </select>
                </label>
              </div>

              {isOwner && newRole === 'admin' && (
                <label className="block text-xs font-bold text-muted-foreground">
                  <span>Email Google quản lý (Cloudflare Access)</span>
                  <input
                    type="email"
                    value={newApprovedManagerEmail}
                    onChange={(e) => setNewApprovedManagerEmail(e.target.value)}
                    placeholder="admin@gmail.com"
                    className="mt-1 h-11 w-full rounded-xl border bg-background px-3 text-sm font-bold"
                  />
                </label>
              )}

              <label className="block text-xs font-bold text-muted-foreground">
                <span>
                  Mức lương {newType === 'hourly' ? 'mỗi giờ' : 'tháng'}
                </span>
                <input
                  type="number"
                  value={newRate}
                  onChange={(e) => setNewRate(Number(e.target.value))}
                  className="mt-1 h-11 w-full rounded-xl border bg-background px-3 text-sm font-bold"
                />
              </label>

              <button
                type="submit"
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-xs font-bold text-primary-foreground shadow-xs hover:opacity-95"
              >
                <Plus className="size-4" />
                Tạo hồ sơ nhân sự
              </button>
            </form>
          </section>
        </div>
      )}
    </>
  );
}

function ProfileTab({
  user,
  onSignOut,
  onSwitchAccount,
}: {
  user: UserProfile;
  onSignOut: () => void;
  onSwitchAccount: () => void;
}) {
  return (
    <div className="mx-auto max-w-md">
      <section className="rounded-[32px] border bg-card p-6 shadow-sm">
        <div className="flex items-center gap-4">
          <div className="grid size-16 place-items-center rounded-2xl bg-secondary text-xl font-bold text-primary">
            {user.initials}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-bold text-foreground">{user.name}</h2>
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                  user.role === 'owner'
                    ? 'bg-purple-100 text-purple-700'
                    : user.role === 'admin'
                      ? 'bg-blue-100 text-blue-700'
                      : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                {user.role}
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Mã NV: {user.employeeCode} · {user.locationName}
            </p>
          </div>
        </div>

        <div className="mt-6 space-y-2 border-t pt-4 text-xs">
          <div className="flex justify-between py-2 border-b">
            <span className="text-muted-foreground">Mã hồ sơ:</span>
            <span className="font-bold">{user.employeeCode}</span>
          </div>
          <div className="flex justify-between py-2 border-b">
            <span className="text-muted-foreground">Xác thực Google:</span>
            <span className="font-bold text-emerald-800">
              {user.role === 'employee'
                ? user.googleEmail || 'Chưa liên kết Google'
                : user.approvedManagerEmail || 'Cloudflare Access'}
            </span>
          </div>
          <div className="flex justify-between py-2 border-b">
            <span className="text-muted-foreground">Số điện thoại:</span>
            <span className="font-bold">{user.phone}</span>
          </div>
          <div className="flex justify-between py-2 border-b">
            <span className="text-muted-foreground">Hình thức lương:</span>
            <span className="font-bold">
              {user.payrollType === 'hourly'
                ? `Lương giờ (${formatMoney(user.hourlyRate)}/h)`
                : `Lương tháng (${formatMoney(user.monthlySalary)})`}
            </span>
          </div>
          <div className="flex justify-between py-2 border-b">
            <span className="text-muted-foreground">Ngày áp dụng:</span>
            <span className="font-bold">{user.effectiveDate}</span>
          </div>
        </div>

        <div className="mt-6 space-y-2">
          <button
            type="button"
            onClick={onSwitchAccount}
            className="flex w-full items-center justify-center gap-2 rounded-xl border bg-background px-4 py-3 text-xs font-bold hover:bg-muted transition"
          >
            <Users className="size-4 text-primary" />
            Đổi tài khoản hoặc phân quyền
          </button>

          <button
            type="button"
            onClick={onSignOut}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-700 hover:bg-rose-100 transition"
          >
            <LogOut className="size-4" />
            Đăng xuất
          </button>
        </div>
      </section>
    </div>
  );
}
