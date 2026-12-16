import type { ComponentProps } from "react";
import type { NotificationCenterClient } from "@/app/notifications/notification-center-client";
import type { getSelfBeautyProfilePage } from "./beauty";
import type { getPostCommentViewer } from "./post-comments";
import type { CustomerBookingSummary } from "./customer-bookings";
export type AppLocalBeautyData = { profile: Extract<Awaited<ReturnType<typeof getSelfBeautyProfilePage>>, {ok:true}>["data"]; commentViewer: Awaited<ReturnType<typeof getPostCommentViewer>>; favorites?: Awaited<ReturnType<typeof import("./account-social").getAccountSavedPosts>> | null; booking: CustomerBookingSummary | null; bookingIsSaved?: boolean; showPhoneVerification?: boolean };
type NotificationSeedProps = ComponentProps<typeof NotificationCenterClient>;
// The native reader still returns a settled JSON seed. Deferred web-only
// presentation props must not widen the authoritative transport contract.
export type AppLocalNotificationData = Required<Pick<NotificationSeedProps, "initialItems" | "initialCursor" | "actionItems">>
  & Pick<NotificationSeedProps, "initialError" | "initialFilter" | "digestId">;
export const APP_LOCAL_PERSONAL_READS = {
  "page.personal-qr": { argumentKeys: [], cacheable: false },
  "customer.reviews": { argumentKeys: ["page","experience"], cacheable: true },
  "page.beauty": { argumentKeys: ["booking","saved"], cacheable: true },
  "page.notifications": { argumentKeys: ["filter","digest"], cacheable: true },
  "http.notifications.feed": { argumentKeys: ["filter","limit","before","id","digest"], cacheable: false },
  "http.notifications.preview": { argumentKeys: ["id","v","requestId","originScope","ifNoneMatch"], cacheable: false },
} as const;
export const APP_LOCAL_PERSONAL_COMMANDS = {
  "http.notifications.preferences.save": { argumentKeys: ["input"] },
  "http.notifications.viewed": { argumentKeys: ["input"] },
  "http.notifications.device.register": { argumentKeys: ["input"] },
  "http.notifications.device.remove": { argumentKeys: ["input"] },
} as const;
export const APP_LOCAL_PERSONAL_PATHS = ["/qr","/beauty","/beauty/library","/notifications","/more/reviews","/rewards"];
