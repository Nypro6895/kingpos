import { notificationCategory } from "./notification-categories";

export const NOTIFICATION_GROUPS = [
  { id: "booking", label: "Appointments", vi: "Lịch hẹn" },
  { id: "visits", label: "Visits", vi: "Lượt khách" },
  { id: "income", label: "My pay & tickets", vi: "Thu nhập & ticket" },
  { id: "rewards", label: "Rewards & gifts", vi: "Điểm thưởng & quà" },
  { id: "team", label: "Team", vi: "Nhân sự" },
  { id: "social", label: "Activity", vi: "Tương tác" },
  { id: "support", label: "Support", vi: "Hỗ trợ" },
  { id: "security", label: "Security", vi: "Bảo mật" },
] as const;
export type NotificationGroup = (typeof NOTIFICATION_GROUPS)[number]["id"];
export type NotificationChannel = "in_app" | "device";
type CatalogEntry = { type: string; group: NotificationGroup; label: string; vi: string; device: boolean; sourceType?: string };
// Only existing producer types/reasons are selectable. Queue position/manual
// turn and Reward suggestions do not gain fictional producers here.
export const NOTIFICATION_CATALOG: readonly CatalogEntry[] = [
  { type: "public_booking_created", group: "booking", label: "New appointment requests", vi: "Lịch hẹn mới cần xác nhận", device: true },
  { type: "booking_change", group: "booking", label: "Appointment confirmations, changes & cancellations", vi: "Xác nhận, đổi hoặc hủy lịch", device: true },
  { type: "booking_reminder", group: "booking", label: "Appointment reminders", vi: "Nhắc lịch hẹn", device: true },
  { type: "salon_check_in", group: "visits", label: "Check-in recorded", vi: "Khách đã check-in", device: false },
  { type: "check_in_identity_confirmation", group: "visits", label: "Confirm a salon check-in", vi: "Xác nhận lượt check-in tại salon", device: true },
  { type: "service_ready", group: "visits", label: "Your staff or chair is ready", vi: "Nhân viên hoặc ghế đã sẵn sàng", device: true },
  { type: "service_relay_offer", group: "visits", label: "A customer is assigned to you", vi: "Bạn được mời nhận khách", device: true },
  { type: "payment_receipt", group: "income", label: "Receipts", vi: "Biên nhận thanh toán", device: false },
  { type: "ticket_recorded", group: "income", label: "Amounts recorded for the first time", vi: "Số tiền được ghi nhận lần đầu", device: false },
  { type: "financial_input_updated.staff", sourceType: "financial_input_updated", group: "income", label: "Corrections to my service, tips or pay", vi: "Điều chỉnh dịch vụ, tip hoặc thu nhập của tôi", device: true },
  { type: "financial_input_updated.owner_manager", sourceType: "financial_input_updated", group: "income", label: "Ticket changes for owner review", vi: "Ticket thay đổi cần chủ xem lại", device: false },
  { type: "daily_report_difference", group: "income", label: "Daily report differences", vi: "Sai lệch báo cáo trong ngày", device: true },
  { type: "payroll_updated", group: "income", label: "My pay period was updated", vi: "Kỳ lương của tôi được cập nhật", device: true },
  { type: "payroll_adjusted", group: "income", label: "My pay was adjusted", vi: "Lương của tôi được điều chỉnh", device: true },
  { type: "payroll_settings_configured", group: "income", label: "Pay settings recorded", vi: "Thiết lập lương được ghi nhận", device: false },
  { type: "reward_confirmation_requested", group: "rewards", label: "A reward needs my confirmation", vi: "Cần tôi xác nhận dùng điểm thưởng", device: true },
  { type: "reward_suggested", group: "rewards", label: "Reward options for my visit", vi: "Lựa chọn điểm thưởng cho lượt khách của tôi", device: false },
  { type: "reward_confirmed", group: "rewards", label: "Reward use confirmed", vi: "Đã xác nhận dùng điểm thưởng", device: false },
  { type: "reward_points_earned", group: "rewards", label: "Reward points recorded after payment", vi: "Điểm thưởng đã ghi nhận sau thanh toán", device: false },
  { type: "reward_redeemed", group: "rewards", label: "Reward applied to a paid ticket", vi: "Điểm thưởng đã dùng trên ticket thanh toán", device: false },
  { type: "gift_received", group: "rewards", label: "A gift card was received", vi: "Đã nhận Gift Card", device: false },
  { type: "gift_claimed", group: "rewards", label: "A gift card was added to my wallet", vi: "Gift Card đã thêm vào ví của tôi", device: false },
  { type: "owner_transfer_invite", group: "team", label: "Ownership invitations", vi: "Lời mời chuyển chủ", device: false },
  { type: "beauty_salon_publication_request", group: "team", label: "Content waiting for approval", vi: "Nội dung chờ duyệt", device: false },
  { type: "post_comment_created", group: "social", label: "Comments and replies", vi: "Bình luận và trả lời", device: false },
  { type: "forum_reply", group: "social", label: "Replies in my discussions", vi: "Trả lời trong thảo luận của tôi", device: false },
  { type: "followed_post_digest", group: "social", label: "Posts from profiles I follow", vi: "Bài viết từ hồ sơ tôi theo dõi", device: false },
  { type: "profile_followed", group: "social", label: "Someone followed my public profile", vi: "Có người theo dõi hồ sơ công khai của tôi", device: false },
  { type: "visit_experience_reply", group: "social", label: "Replies to my experience", vi: "Salon trả lời trải nghiệm của tôi", device: false },
  { type: "visit_experience_issue", group: "social", label: "Customer experiences shared with my salon", vi: "Khách chia sẻ trải nghiệm với salon", device: false },
  { type: "support_reply", group: "support", label: "Support replies", vi: "Hỗ trợ trả lời", device: false },
  { type: "support_case", group: "support", label: "Updates to my support requests", vi: "Cập nhật yêu cầu hỗ trợ", device: false },
  { type: "review_receipt", group: "support", label: "Review request received", vi: "Đã nhận yêu cầu xem xét", device: false },
  { type: "review_decision", group: "support", label: "Review decisions", vi: "Kết quả xem xét", device: false },
  { type: "review_information", group: "support", label: "More information is needed", vi: "Cần bổ sung thông tin", device: true },
  { type: "admin_message", group: "support", label: "Messages from Reylumi", vi: "Tin nhắn từ Reylumi", device: false },
  { type: "login_alert", group: "security", label: "New sign-in alerts", vi: "Cảnh báo đăng nhập mới", device: true },
  { type: "security_account_changed", group: "security", label: "Password, verified email or phone changed", vi: "Mật khẩu, email hoặc điện thoại đã xác minh thay đổi", device: true },
  { type: "security_two_factor_changed", group: "security", label: "Two-step verification or recovery codes changed", vi: "Xác minh hai bước hoặc mã khôi phục thay đổi", device: true },
  { type: "support_account_secured", group: "security", label: "My account was secured", vi: "Tài khoản đã được bảo vệ", device: false },
  { type: "support_account_status_updated", group: "security", label: "Account status updates", vi: "Trạng thái tài khoản thay đổi", device: false },
  { type: "campaign_credits", group: "team", label: "Campaign credit updates", vi: "Cập nhật tín dụng chiến dịch", device: false },
  { type: "campaign_pause_reminder", group: "team", label: "Paused campaigns", vi: "Chiến dịch đang tạm dừng", device: false },
];
export function notificationPreferenceType(type: string, kind?: string | null) {
  if (type === "financial_input_updated" && (kind === "staff" || kind === "owner_manager")) return type + "." + kind;
  return type === "booking_reminder" && kind === "staff" ? type + ".staff" : type;
}
export function notificationCatalogEntry(type: string) { return NOTIFICATION_CATALOG.find(entry => entry.type === type); }
export type NotificationTypePreference = { notification_type: string; channel: NotificationChannel; enabled: boolean; salon_id: string | null };
export const NOTIFICATION_PREVIEW_MODES = ["private", "compact", "detail"] as const;
type NotificationPreviewMode = (typeof NOTIFICATION_PREVIEW_MODES)[number];
// These are account preferences, never selectable or deliverable event types.
export const PREVIEW_FLAGS = { private: "preview.private", detail: "preview.detail" } as const;
export function notificationPreviewMode(rows: NotificationTypePreference[]): NotificationPreviewMode {
  const enabled = (key: string) => rows.some(row => row.notification_type === key
    && row.channel === "device" && row.salon_id === null && row.enabled === true);
  return enabled(PREVIEW_FLAGS.private) ? "private" : enabled(PREVIEW_FLAGS.detail) ? "detail" : "compact";
}
export type NotificationDeliverySettings = {
  inAppEnabled: boolean; deviceEnabled: boolean; quietEnabled: boolean; quietStart: string; quietEnd: string;
  timeZone: string; morningSummary: boolean; sensitivePreview: boolean; previewMode: NotificationPreviewMode;
};
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationDeliverySettings = {
  inAppEnabled: true, deviceEnabled: true, quietEnabled: false, quietStart: "22:00", quietEnd: "07:00",
  timeZone: "America/Chicago", morningSummary: true, sensitivePreview: false, previewMode: "compact",
};
export function effectiveNotificationPreference(type: string, channel: NotificationChannel, rows: NotificationTypePreference[], legacy: Record<string, boolean>, salonId: string | null = null) {
  const source = notificationCatalogEntry(type)?.sourceType ?? type;
  const match = (key: string, salon: string | null) => rows.find(row => row.notification_type === key && row.channel === channel && row.salon_id === salon)?.enabled;
  const explicit = (salonId ? match(type, salonId) ?? match(source, salonId) : undefined) ?? match(type, null) ?? match(source, null);
  if (explicit !== undefined) return explicit;
  const category = notificationCategory(source);
  if (legacy[category] === false && (category !== "security" || source === "login_alert")) return false;
  return channel === "in_app" || (notificationCatalogEntry(type)?.device ?? false);
}
export function validNotificationSettingsPatch(value: unknown): value is Partial<NotificationDeliverySettings> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const booleans = new Set(["inAppEnabled", "deviceEnabled", "quietEnabled", "morningSummary", "sensitivePreview"]);
  const entries = Object.entries(value);
  if (!entries.length || entries.length > Object.keys(DEFAULT_NOTIFICATION_SETTINGS).length) return false;
  return entries.every(([key, item]) => {
    if (booleans.has(key)) return typeof item === "boolean";
    if (key === "previewMode") return NOTIFICATION_PREVIEW_MODES.some(mode => mode === item);
    if (key === "quietStart" || key === "quietEnd") return typeof item === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(item);
    if (key === "timeZone" && typeof item === "string" && item.length <= 100) {
      try { new Intl.DateTimeFormat("en", { timeZone: item }).format(); return true; } catch { return false; }
    }
    return false;
  });
}
export function notificationSettingsFromRow(row?: Record<string, unknown> | null): NotificationDeliverySettings {
  const d = DEFAULT_NOTIFICATION_SETTINGS;
  const previewMode = NOTIFICATION_PREVIEW_MODES.find(mode => mode === row?.preview_mode) ?? d.previewMode;
  return {
    inAppEnabled: typeof row?.in_app_enabled === "boolean" ? row.in_app_enabled : d.inAppEnabled,
    deviceEnabled: typeof row?.device_enabled === "boolean" ? row.device_enabled : d.deviceEnabled,
    quietEnabled: typeof row?.quiet_enabled === "boolean" ? row.quiet_enabled : d.quietEnabled,
    quietStart: typeof row?.quiet_start === "string" ? row.quiet_start.slice(0, 5) : d.quietStart,
    quietEnd: typeof row?.quiet_end === "string" ? row.quiet_end.slice(0, 5) : d.quietEnd,
    timeZone: typeof row?.time_zone === "string" ? row.time_zone : d.timeZone,
    morningSummary: typeof row?.morning_summary === "boolean" ? row.morning_summary : d.morningSummary,
    previewMode,
    sensitivePreview: previewMode !== "private" && row?.sensitive_preview === true,
  };
}
