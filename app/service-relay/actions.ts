"use server";
import { membershipPluginAccess, reylumiMembershipRuntime } from "@/lib/reylumi-membership-runtime";
import { sharedPosLines } from "@/lib/pos-shared-line-ids";
import { getStaffPortalIdentity } from "@/lib/staff-portal-identity";
import { getCurrentBusinessContext } from "@/lib/current-context";
import {
  createAuthenticatedSupabaseServerClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import { marketPluginContext } from "@/lib/market-plugins";
import { broadcastPosStaffChange } from "@/lib/pos-staff-realtime-server";
import { revalidatePath } from "next/cache";
import {
  SERVICE_RELAY_PLUGIN,
  type RelayWorkspace,
} from "@/types/service-relay";
import type {
  HeldVisitState,
  ScanDeskLine,
  HoldPosDraftInput,
  UpdatePosHeldTicketInput,
} from "@/types/staff-scan";
import type { RelayTicket } from "@/types/service-relay";
import type { AppointmentVisitStaffInput, AppointmentVisitStaffResult } from "@/types/service-relay";

const assignmentUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function loadAppointmentVisitStaff(visitId: string): Promise<AppointmentVisitStaffResult> {
  try {
    if (!assignmentUuid.test(visitId)) throw new Error("Refresh Waiting before changing staff.");
    const { client, salonId } = await deskContext();
    const { data, error } = await client.rpc("get_appointment_visit_assignment", { p_salon: salonId, p_visit: visitId });
    if (error) throw new Error(error.message);
    return { data };
  } catch (error) { return { error: message(error) }; }
}

export async function reassignAppointmentVisitStaff(input: AppointmentVisitStaffInput): Promise<AppointmentVisitStaffResult> {
  try {
    if (!input || ![input.visitId, input.staffId, input.bookingLineId].every(id => assignmentUuid.test(id)) ||
        !Number.isSafeInteger(input.revision) || input.revision < 0) throw new Error("Refresh Waiting before changing staff.");
    const { client, salonId } = await deskContext();
    const { data, error } = await client.rpc("reassign_appointment_visit_staff", {
      p_salon: salonId, p_visit: input.visitId, p_staff: input.staffId,
      p_expected: input.revision, p_booking_line: input.bookingLineId,
    });
    if (error) throw new Error(error.message);
    revalidateServiceRelay();
    await broadcastPosStaffChange(salonId, "waiting");
    await broadcastPosStaffChange(salonId, "pos");
    return { data };
  } catch (error) { return { error: message(error) }; }
}

function message(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Please reconnect and try again.";
}
function revalidateServiceRelay() {
  // Retained pages may have disconnected their realtime listeners.
  for (const path of [
    "/staff/scan",
    "/staff/today",
    "/staff/my-work",
    "/notifications",
  ])
    revalidatePath(path);
}
async function staffContext() {
  const { context, staff, supabase } = await getStaffPortalIdentity();
  if (!context.currentSalon || !staff || !supabase)
    throw new Error("Open your Staff workspace first.");
  return { client: supabase, salonId: context.currentSalon.id };
}
async function deskContext() {
  const context = await getCurrentBusinessContext();
  const client = await createAuthenticatedSupabaseServerClient();
  if (!context.user || !context.currentSalon || !client)
    throw new Error("Open your salon POS first.");
  return { client, salonId: context.currentSalon.id };
}
export async function serviceRelayInstalled(salonId: string) {
  // Authorize the salon before the privileged membership read. A missing
  // manual installation row is not evidence of access through RLS.
  const { client } = await marketPluginContext(salonId);
  const { data, error } = await client
    .from("salon_market_plugins")
    .select("plugin_id")
    .eq("salon_id", salonId)
    .eq("plugin_id", SERVICE_RELAY_PLUGIN)
    .maybeSingle();
  if (error) throw new Error("Could not load Phone Checkin.");
  return membershipPluginAccess(await reylumiMembershipRuntime(salonId), SERVICE_RELAY_PLUGIN, Boolean(data));
}
export async function setServiceRelayPlugin(installed: boolean) {
  try {
    const { client, salonId } = await marketPluginContext();
    const { error } = installed
      ? await client
          .from("salon_market_plugins")
          .upsert(
            { salon_id: salonId, plugin_id: SERVICE_RELAY_PLUGIN },
            { onConflict: "salon_id,plugin_id", ignoreDuplicates: true },
          )
      : await client
          .from("salon_market_plugins")
          .delete()
          .eq("salon_id", salonId)
          .eq("plugin_id", SERVICE_RELAY_PLUGIN);
    if (error) throw new Error(error.message);
    revalidatePath("/market");
    await broadcastPosStaffChange(salonId, "pos");
    return { installed };
  } catch (error) {
    return { error: message(error) };
  }
}
export async function loadServiceRelay(
  desk = false,
): Promise<{ data?: RelayWorkspace; error?: string }> {
  try {
    const { client, salonId } = desk
      ? await deskContext()
      : await staffContext();
    const { data, error } = await client.rpc("service_relay_workspace", {
      p_salon: salonId,
      p_desk: desk,
    });
    if (error) throw new Error(error.message);
    return { data: data as RelayWorkspace };
  } catch (error) {
    return { error: message(error) };
  }
}
export async function respondServiceRelay(offerId: string, accept: boolean) {
  try {
    const { client, salonId } = await staffContext();
    const { error } = await client.rpc("service_relay_respond", {
      p_salon: salonId,
      p_offer: offerId,
      p_accept: accept,
    });
    if (error) throw new Error(error.message);
    revalidateServiceRelay();
    await broadcastPosStaffChange(salonId, "pos");
    return { ok: true };
  } catch (error) {
    return { error: message(error) };
  }
}
export async function saveServiceRelay(input: {
  offerId: string;
  lines: { id: string; serviceId: string; amount: string }[];
  done: boolean;
  revision: number;
}) {
  try {
    const { client, salonId } = await staffContext();
    const { error } = await client.rpc("service_relay_save", {
      p_salon: salonId,
      p_offer: input.offerId,
      p_lines: sharedPosLines(input.lines),
      p_done: input.done,
      p_expected: input.revision,
    });
    if (error) throw new Error(error.message);
    revalidateServiceRelay();
    await broadcastPosStaffChange(salonId, "pos");
    return { ok: true };
  } catch (error) {
    return { error: message(error) };
  }
}
export async function submitServiceRelay(input: {
  visitId: string;
  revision: number;
  tip: number;
  discount: number;
  rewardQuote?: string | null;
}) {
  try {
    const { client, salonId } = await deskContext();
    const { data, error } = await client.rpc("reward_service_relay_submit", {
      p_salon: salonId,
      p_visit: input.visitId,
      p_expected: input.revision,
      p_tip: input.tip,
      p_discount: input.discount,
      p_quote: input.rewardQuote ?? null,
    });
    if (error) throw new Error(error.message);
    revalidateServiceRelay();
    await broadcastPosStaffChange(salonId, "pos");
    return { ok: true, ticketId: String(data.ticketId) };
  } catch (error) {
    return { error: message(error) };
  }
}
export async function issueServiceRelayPass(token: string, visitId: string) {
  try {
    const client = createSupabaseServerClient();
    if (!client) throw new Error("Check-in is unavailable.");
    const { data, error } = await client.rpc("service_relay_issue_pass", {
      p_token: token,
      p_visit: visitId,
    });
    if (error) throw new Error(error.message);
    return { data: data as { passToken: string; queueNumber: number } | null };
  } catch (error) {
    return { error: message(error) };
  }
}
export async function findServiceRelay(code: string) {
  try {
    const { client, salonId } = await staffContext();
    const { error } = await client.rpc("service_relay_claim", {
      p_salon: salonId,
      p_code: code.trim(),
    });
    if (error) throw new Error(error.message);
    revalidateServiceRelay();
    await broadcastPosStaffChange(salonId, "pos");
    return { ok: true };
  } catch (error) {
    return { error: message(error) };
  }
}

export async function saveServiceRelayAtDesk(input: {
  visitId: string;
  revision: number;
  lines: ScanDeskLine[];
}) {
  try {
    const { client, salonId } = await deskContext();
    const { error } = await client.rpc("staff_scan_desk_save", {
      p_salon: salonId,
      p_visit: input.visitId,
      p_expected: input.revision,
      p_lines: sharedPosLines(input.lines),
    });
    if (error) throw new Error(error.message);
    revalidateServiceRelay();
    await broadcastPosStaffChange(salonId, "pos");
    return { ok: true };
  } catch (error) {
    return { error: message(error) };
  }
}

export async function holdPosDraft(input: HoldPosDraftInput) {
  try {
    const { client, salonId } = await deskContext();
    const { data, error } = await client.rpc("phone_checkin_hold_pos_draft", {
      p_salon: salonId,
      p_note: input.note ?? "",
      p_request: input.requestId,
      p_customer: input.customerId,
      p_key: null,
      p_signature: null,
      p_visit: input.visitId ?? null,
      p_lines: sharedPosLines(input.lines),
      p_tip: input.tip,
      p_discount: input.discount,
    });
    if (error) throw new Error(error.message);
    revalidateServiceRelay();
    await broadcastPosStaffChange(salonId, "pos");
    return { shared: Boolean(data), ticket: data as RelayTicket | null };
  } catch (error) {
    return { error: message(error) };
  }
}
export async function updatePosHeldTicket(
  input: UpdatePosHeldTicketInput,
): Promise<{
  ticket?: RelayTicket;
  ticketId?: string;
  alreadyClosed?: boolean;
  error?: string;
}> {
  try {
    const { client, salonId } = await deskContext();
    const { data, error } = await client.rpc(
      "phone_checkin_update_pos_ticket",
      {
        p_salon: salonId,
        p_visit: input.visitId,
        p_expected: input.revision,
        p_lines: sharedPosLines(input.lines),
        p_tip: input.tip,
        p_discount: input.discount,
        p_note: input.note ?? "",
        p_finalize: input.finalize,
      },
    );
    if (error) throw new Error(error.message);
    revalidateServiceRelay();
    await broadcastPosStaffChange(salonId, "pos");
    return data;
  } catch (error) {
    return { error: message(error) };
  }
}
export async function notifyPersonalReady(input: {
  visitId: string;
  staffId: string | null;
  chair: string;
  requestId: string;
}) {
  try {
    const { client, salonId } = await deskContext();
    const { error } = await client.rpc("personal_qr_notify_ready", {
      p_salon: salonId,
      p_visit: input.visitId,
      p_staff: input.staffId,
      p_chair: input.chair,
      p_request: input.requestId,
    });
    if (error) throw new Error(error.message);
    revalidatePath("/qr");
    revalidatePath("/notifications");
    await broadcastPosStaffChange(salonId, "waiting");
    return { ok: true };
  } catch (error) {
    return { error: message(error) };
  }
}
export async function getPosHeldTicketState(
  visitId: string,
): Promise<{ data?: HeldVisitState; error?: string }> {
  try {
    const { client, salonId } = await deskContext();
    const { data, error } = await client.rpc("phone_checkin_visit_state", {
      p_salon: salonId,
      p_visit: visitId,
    });
    if (error) throw new Error(error.message);
    return { data: data as HeldVisitState };
  } catch (error) {
    return { error: message(error) };
  }
}

export async function cancelPosHeldTicket(input: { visitId: string; revision: number }): Promise<{ ok?: boolean; error?: string }> {
  try {
    const { client, salonId } = await deskContext();
    const { error } = await client.rpc("phone_checkin_cancel_pos_ticket", {
      p_salon: salonId, p_visit: input.visitId, p_expected: input.revision
    });
    if (error) throw new Error(error.message);
    await broadcastPosStaffChange(salonId, "pos");
    return { ok: true };
  } catch (error) { return { error: error instanceof Error ? error.message : "Could not delete saved ticket." }; }
}
