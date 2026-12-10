import type { AppNotification } from "@/lib/app-notifications";
import { staffLinkCodeHref } from "@/lib/staff-settings-navigation";
import {
  getManageWorkspaceId,
  getStaffWorkspaceId,
} from "@/lib/current-context";
import type {
  SalonStaffConnectionRequestWithDetails,
  StaffConnectionDashboardRequest,
} from "@/types/staff-salon-connection";
import type {
  NotificationFeedGroup,
  NotificationFeedGroupKey,
  NotificationFeedItem,
} from "@/types/notifications";

export const BEAUTY_SALON_PUBLICATION_REQUEST_TYPE =
  "beauty_salon_publication_request";
export const BEAUTY_SALON_PUBLICATION_REQUEST_HREF =
  "/salon-profile/client-transformations";
export const PUBLIC_BOOKING_CREATED_TYPE = "public_booking_created";
export const PUBLIC_BOOKING_HREF = "/bookings";

function titleCase(value: string) {
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function relativeTime(value: string, now = new Date()) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Recently";
  }

  const seconds = Math.max(
    0,
    Math.floor((now.getTime() - date.getTime()) / 1000),
  );

  if (seconds < 60) {
    return "Just now";
  }

  const minutes = Math.floor(seconds / 60);

  if (minutes < 60) {
    return `${minutes}m`;
  }

  const hours = Math.floor(minutes / 60);

  if (hours < 24) {
    return `${hours}h`;
  }

  const days = Math.floor(hours / 24);

  if (days < 7) {
    return `${days}d`;
  }

  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
  }).format(date);
}

function isSameDate(left: Date, right: Date) {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

function safeNotificationHref(href: string | null | undefined) {
  const trimmed = href?.trim() ?? "";

  return trimmed.startsWith("/") && !trimmed.startsWith("//") && !/[\\\r\n]|%5c|%00/i.test(trimmed)
    ? trimmed
    : "/notifications";
}

function matchesPath(href: string, path: string) {
  const [pathname] = href.split(/[?#]/);

  return pathname === path || pathname.startsWith(`${path}/`);
}

export function resolveAppNotificationDestination(
  notification: AppNotification,
) {
  if (
    notification.recipient_kind === "customer" &&
    notification.booking_id &&
    !["payment_receipt", "salon_check_in"].includes(
      notification.notification_type,
    )
  ) {
    const href = `/my-bookings/${notification.booking_id}`;

    return {
      href,
      label: appNotificationActionLabel(href),
      workspaceId: null,
    };
  }

  let href =
    notification.notification_type === "owner_transfer_invite"
      ? "/my-place"
      : safeNotificationHref(notification.href);
  // Existing Personal screens accept only hints for already-authorized records.
  // Match the complete canonical event key; never extract IDs from prose.
  if (notification.recipient_kind === "customer" && ["reward_points_earned", "reward_redeemed"].includes(notification.notification_type)) {
    const ledger = notification.event_key?.match(new RegExp(`^${notification.notification_type}:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`, "i"));
    const url = new URL(href, "https://notification.invalid");
    const salons = url.searchParams.getAll("salon");
    if (url.pathname === "/rewards" && ledger && salons.length === 1 && salons[0].toLowerCase() === notification.salon_id?.toLowerCase()
      && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(salons[0])) {
      url.searchParams.set("ledger", ledger[1].toLowerCase()); href = url.pathname + url.search + url.hash;
    }
  }
  if (notification.notification_type === "salon_check_in" && notification.recipient_kind === "customer") {
    const visit = href.match(/^\/notifications\/visits\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[?#].*)?$/i);
    if (visit) href = `/qr?visit=${visit[1].toLowerCase()}`;
  }
  // Old notices already contain the exact event in their immutable event key.
  // Never infer an ID from a date, title, notification ID or nearby operation.
  if (["financial_input_updated","ticket_recorded"].includes(notification.notification_type)) {
    const path=href.split(/[?#]/)[0],owner=notification.recipient_kind==="owner_manager"&&path==="/staff/today",staff=notification.recipient_kind==="staff"&&path==="/staff/my-work";
    const event=notification.event_key?.match(/^financial-input(?:-owner)?:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    if((owner||staff)&&event){const url=new URL(href,"https://notification.invalid");if(!url.searchParams.has("inputEvent")&&url.searchParams.has("eventDate")){url.searchParams.set("inputEvent",event[1].toLowerCase());href=url.pathname+url.search+url.hash;}}
  }
  if (notification.notification_type === "payroll_updated" && notification.recipient_kind === "staff" &&
    href.split(/[?#]/)[0] === "/staff/my-work") href = `${href.split("#")[0]}#input-history`;
  const shouldOpenManageWorkspace =
    notification.recipient_kind === "owner_manager" &&
    Boolean(notification.salon_id) &&
    (matchesPath(href, "/campaigns") ||
      matchesPath(href, "/bookings") ||
      matchesPath(href, "/pos-tickets") ||
      matchesPath(href, "/reports") ||
      matchesPath(href, "/salon-profile") ||
      matchesPath(href, "/staff") ||
      matchesPath(href, "/salon-settings"));

  return {
    href,
    label: appNotificationActionLabel(href),
    workspaceId:
      shouldOpenManageWorkspace && notification.salon_id
        ? getManageWorkspaceId(notification.salon_id)
        : notification.recipient_kind === "staff" &&
            notification.salon_id &&
            (matchesPath(href, "/staff/appointments") || matchesPath(href, "/staff/my-work") || matchesPath(href, "/staff/today"))
          ? getStaffWorkspaceId(notification.salon_id)
          : null,
  };
}

function appNotificationActionLabel(href: string) {
  if (href.startsWith("/my-bookings")) {
    return "View booking";
  }

  if (href.startsWith("/bookings")) {
    return "Review booking";
  }

  if (href.startsWith("/staff/appointments")) {
    return "View appointment";
  }

  if (href.startsWith("/salon-profile/client-transformations")) {
    return "Review";
  }

  return "Open";
}

function staffRequestTimestamp(request: StaffConnectionDashboardRequest) {
  return (
    request.updated_at ??
    request.created_at ??
    request.accepted_at ??
    request.declined_at ??
    request.cancelled_at ??
    request.revoked_at
  );
}

export function appNotificationToFeedItem(
  notification: AppNotification,
  now = new Date(),
): NotificationFeedItem {
  const kindLabel = notification.notification_type.startsWith("forum_") ? "Forum reply" : titleCase(notification.notification_type || "Notification");
  const destination = resolveAppNotificationDestination(notification);

  return {
    action: {
      href: destination.href,
      label: destination.label,
      notificationId: notification.id,
      type: "open-app",
      workspaceId: destination.workspaceId,
    },
    thumbnailUrl: notification.thumbnail_url,
    notificationType: notification.notification_type,
    booking:
      notification.booking_id && notification.booking_updated_at
        ? {
            id: notification.booking_id,
            updatedAt: notification.booking_updated_at,
            recipientKind: notification.recipient_kind,
            actionable: notification.booking_actionable === true,
          }
        : undefined,
      body: notification.body ?? notification.appointment_summary ?? null,
      appointmentSummary: notification.body && notification.appointment_summary !== notification.body ? notification.appointment_summary : null,
    createdAt: notification.created_at,
    id: `app:${notification.id}`,
    kindLabel,
    meta: `${relativeTime(notification.created_at, now)} - ${kindLabel}`,
    source: "app",
    status: notification.read_at ? "read" : "unread",
    title: notification.title,
    unread: !notification.read_at,
  };
}

export function staffDashboardRequestToFeedItem(
  request: StaffConnectionDashboardRequest,
  now = new Date(),
): NotificationFeedItem {
  const isInvite = request.direction === "salon_invite";
  const pending = request.status === "pending";
  const staffIdToLink = pending && isInvite && request.connection_method === "link_code"
    ? request.staff_id : null;
  const title = isInvite
    ? `Invitation from ${request.salon_name}`
    : `Application to ${request.salon_name}`;
  const fallbackBody = isInvite
    ? `Invited as ${request.staff_job_title ?? "Staff"}`
    : `Requested title ${request.requested_job_title ?? "Not specified"}`;
  const action = pending
    ? isInvite
      ? staffIdToLink ? {
          href: staffLinkCodeHref(staffIdToLink),
          label: "Enter link code",
          type: "link" as const,
        } : request.connection_method === "link_code" ? {
          href: "/my-place#staff",
          label: "View",
          type: "link" as const,
        } : {
          requestId: request.id,
          type: "staff-invite" as const,
        }
      : {
          requestId: request.id,
          type: "staff-application" as const,
        }
    : {
        href: "/staff/connections",
        label: "View",
        type: "link" as const,
      };

  return {
    action,
    body: staffIdToLink ? null : request.message ?? fallbackBody,
    createdAt: staffRequestTimestamp(request),
    id: `staff:${request.id}`,
    kindLabel: isInvite ? "Staff invite" : "Staff application",
    meta: `${relativeTime(staffRequestTimestamp(request), now)} - ${request.status}`,
    source: "staff",
    status: request.status,
    title,
    unread: pending,
  };
}

export function managerRequestToFeedItem(
  request: SalonStaffConnectionRequestWithDetails,
  now = new Date(),
): NotificationFeedItem {
  const applicant =
    request.staff?.display_name ??
    request.account?.display_name ??
    request.target_email_normalized ??
    "Applicant";
  const role = request.requested_job_title
    ? ` - ${request.requested_job_title}`
    : "";

  return {
    action: {
      href: "/staff",
      label: "Review",
      type: "manager-review",
    },
    body: request.message ?? `${applicant}${role}`,
    createdAt: request.created_at,
    id: `manager:${request.id}`,
    kindLabel: "Manager review",
    meta: `${relativeTime(request.created_at, now)} - ${request.status}`,
    source: "manager",
    status: request.status,
    title: "Staff application pending",
    unread: request.status === "pending",
  };
}

export function managerApplicationsSummaryToFeedItem(
  count: number,
  now = new Date(),
): NotificationFeedItem {
  return {
    action: {
      href: "/staff",
      label: "Review",
      type: "manager-review",
    },
    body: `${count} pending staff application${count === 1 ? "" : "s"}`,
    createdAt: now.toISOString(),
    id: "manager:pending-summary",
    kindLabel: "Manager review",
    meta: "Needs action",
    source: "manager",
    status: "pending",
    title: "Staff applications need review",
    unread: count > 0,
  };
}

export function sortNotificationFeedItems(items: NotificationFeedItem[]) {
  return [...items].sort((left, right) => {
    if (left.unread !== right.unread) {
      return left.unread ? -1 : 1;
    }

    return (
      new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()
    );
  });
}

export function groupNotificationFeedItems(
  items: NotificationFeedItem[],
  now = new Date(),
): NotificationFeedGroup[] {
  const buckets: Record<NotificationFeedGroupKey, NotificationFeedItem[]> = {
    earlier: [],
    new: [],
    today: [],
  };

  for (const item of sortNotificationFeedItems(items)) {
    const createdAt = new Date(item.createdAt);

    if (item.unread) {
      buckets.new.push(item);
    } else if (
      !Number.isNaN(createdAt.getTime()) &&
      isSameDate(createdAt, now)
    ) {
      buckets.today.push(item);
    } else {
      buckets.earlier.push(item);
    }
  }

  const groups: NotificationFeedGroup[] = [
    { id: "new", items: buckets.new, title: "New" },
    { id: "today", items: buckets.today, title: "Today" },
    { id: "earlier", items: buckets.earlier, title: "Earlier" },
  ];

  return groups.filter((group) => group.items.length > 0);
}
