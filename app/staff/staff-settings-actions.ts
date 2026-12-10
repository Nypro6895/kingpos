"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  createSalonStaffInviteAction,
  resendSalonStaffInviteAction,
  reviewStaffSalonApplicationAction,
  revokeSalonStaffInviteAction,
} from "./actions";
import { getCurrentBusinessContext, isOwnerMembership } from "@/lib/current-context";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import { staffTeamSettingsHref, type StaffWorkspaceSearchParams } from "@/lib/staff-settings-navigation";
import { withSettingsTarget } from "@/lib/settings-target-context";

function inviteNotice(message: string, delivery: { status: string; recipient?: string | null; reason?: string } | undefined) {
  if (delivery?.status === "sent") return delivery.recipient ? `${message} Email sent to ${delivery.recipient}.` : `${message} Email sent.`;
  if (delivery?.status === "failed") return `${message} Email delivery failed: ${delivery.reason ?? "Try again."}`;
  if (delivery?.status === "unknown") return `${message} Email delivery is unconfirmed. Check delivery before resending.`;
  return delivery?.reason ? `${message} Email not sent: ${delivery.reason}` : message;
}

export async function runStaffSettingsRequest(salonId: string, action: "invite" | "resend" | "revoke" | "review", form: FormData) {
  let params: StaffWorkspaceSearchParams;
  const requestId = String(form.get("request_id") ?? "");
  try {
    params = await withSettingsTarget(salonId, async (): Promise<StaffWorkspaceSearchParams> => {
      switch (action) {
        case "invite": {
          const result = await createSalonStaffInviteAction(form);
          if (!result.ok) return {
            connection_error: result.error.message,
            invite_email: String(form.get("email") ?? ""),
            invite_phone: String(form.get("phone") ?? ""),
            invite_staff: String(form.get("staff_id") ?? ""),
          };
          return {
            connection_notice: inviteNotice("Invitation created.", result.data.email_delivery),
            invite_request: result.data.request.id,
            invite_token: result.data.invite_token,
          };
        }
        case "resend": {
          const result = await resendSalonStaffInviteAction(form);
          return result.ok ? {
            connection_notice: inviteNotice("Invitation resent. Old invite links are now invalid.", result.data.email_delivery),
            invite_request: result.data.result.request_id,
            invite_token: result.data.invite_token,
          } : { connection_error: result.error.message, invite_request: requestId };
        }
        case "revoke": {
          const result = await revokeSalonStaffInviteAction(form);
          return result.ok ? { connection_notice: "Invitation revoked." } : { connection_error: result.error.message, invite_request: requestId };
        }
        case "review": {
          const result = await reviewStaffSalonApplicationAction(form);
          return result.ok ? { connection_notice: "Application reviewed." } : { connection_error: result.error.message, invite_request: requestId };
        }
      }
    }, "manage");
  } catch (error) {
    params = { connection_error: error instanceof Error ? error.message : "Could not update staff connection." };
  }
  revalidatePath("/settings");
  redirect(staffTeamSettingsHref(salonId, params, "staff-requests"));
}

export async function becomeOwnerStaffInSettings(salonId: string) {
  let params: StaffWorkspaceSearchParams;
  try {
    await withSettingsTarget(salonId, async () => {
      const context = await getCurrentBusinessContext();
      if (!context.user || !isOwnerMembership(context.currentMembership)) {
        throw new Error("Only the salon owner can become staff.");
      }
      const supabase = await createAuthenticatedSupabaseServerClient();
      if (!supabase) throw new Error("Your session is unavailable. Sign in again.");
      const { error } = await supabase.rpc("become_salon_owner_staff", { p_salon_id: salonId });
      if (error) throw new Error("Unable to create your staff profile. Please try again.");
    }, "manage");
    revalidatePath("/", "layout");
    params = { connection_notice: "Your staff profile is ready." };
  } catch (error) {
    params = { connection_error: error instanceof Error ? error.message : "Could not create your staff profile." };
  }
  redirect(staffTeamSettingsHref(salonId, params, "staff-requests"));
}
