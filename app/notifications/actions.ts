"use server";

import {
  getCurrentAppNotification,
  markAppNotificationRead,
  markAppNotificationsRead,
} from "@/lib/app-notifications";
import { getCurrentBusinessContext } from "@/lib/current-context";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import type { NoShowHistoryItem } from "@/lib/booking-no-show";
import { getAppNotificationScopeForContext } from "@/lib/workspace-pending";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

function readString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function revalidateAppNotificationSurfaces() {
  revalidatePath("/notifications");
}

export async function openAppNotificationAction(formData: FormData) {
  const notificationId = readString(formData, "notification_id");
  const notification = /^[0-9a-f-]{36}$/i.test(notificationId) ? await getCurrentAppNotification(notificationId) : null;
  if (!notification) redirect("/notifications?error=unavailable");

  // Keep inbox clicks on the same freshly authorized hosted path as push.
  // Installed clients must not switch straight to an older bundled detail view.
  // The authorized route owns direct-page reads. A concise preview owns its
  // read only once the user can actually see its contents.
  redirect(`/notifications/open/${notification.id}`);
}

export async function markAppNotificationReadAction(formData: FormData) {
  const notificationId = readString(formData, "notification_id");

  if (notificationId) {
    const didMarkRead = await markAppNotificationRead(notificationId);

    if (didMarkRead) {
      revalidateAppNotificationSurfaces();
    }
  }
}

export async function markAllAppNotificationsReadAction() {
  const context = await getCurrentBusinessContext();

  if (!context.user) {
    return;
  }

  const didMarkRead = await markAppNotificationsRead(
    getAppNotificationScopeForContext(context),
  );

  if (didMarkRead) {
    revalidateAppNotificationSurfaces();
  }
}

export async function runNotificationBookingAction(input: {
  notificationId: string;
  command: "confirm" | "cancel";
  expectedUpdatedAt: string;
  acknowledgeNoShow?: boolean;
}): Promise<{
  ok: boolean; message?: string; code?: string; noShowHistory?: NoShowHistoryItem[];
  viewerId?: string; salonId?: string;
  committedBooking?: { id: string; status: string; confirmationStatus: string; updatedAt: string };
}> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!input || !uuid.test(input.notificationId ?? "") || !["confirm", "cancel"].includes(input.command)
    || typeof input.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(input.expectedUpdatedAt)))
    return { ok: false, message: "The appointment has changed. Open it to review the current date and time." };
  // A mutation has its own fresh session and SQL authority check. A preview,
  // active shell, forwarded salon or cached read scope cannot authorize it.
  const client = await createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true, throwOnRejected: true });
  if (!client) return { ok: false, message: "Please sign in again." };
  const { data, error } = await client.rpc("respond_notification_booking_request", {
    p_notification_id: input.notificationId.toLowerCase(), p_command: input.command,
    p_expected_updated_at: input.expectedUpdatedAt, p_acknowledge_no_show: input.acknowledgeNoShow === true,
  });
  if (error) return { ok: false, code: "outcome_unverified", message: "The appointment response could not be verified. Reopen it before trying again." };
  if (!data || data.ok !== true) return { ok: false, code: data?.code, message: data?.message ?? "Unable to save this appointment. Reopen it before trying again.", noShowHistory: data?.noShowHistory };
  const booking = data.committedBooking;
  if (!uuid.test(data.viewerId ?? "") || !uuid.test(data.salonId ?? "") || !booking || !uuid.test(booking.id ?? "")
    || typeof booking.status !== "string" || typeof booking.confirmationStatus !== "string"
    || typeof booking.updatedAt !== "string" || !Number.isFinite(Date.parse(booking.updatedAt)))
    return { ok: false, code: "outcome_unverified", message: "The appointment response could not be verified. Reopen it before trying again." };
  // Canonical SQL owns notices/outbox and the versioned booking-change trigger.
  // Returning its closed commit avoids broad layout invalidation and reloads.
  return { ok: true, viewerId: data.viewerId, salonId: data.salonId, committedBooking: {
    id: booking.id, status: booking.status, confirmationStatus: booking.confirmationStatus, updatedAt: booking.updatedAt,
  } };
}
