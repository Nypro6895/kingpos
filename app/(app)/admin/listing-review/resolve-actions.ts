"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformAdmin } from "@/lib/platform-admin/auth";
import { PLATFORM_ADMIN_PERMISSIONS as P } from "@/lib/platform-admin/permissions";
import { callPlatformAdminRpc } from "@/lib/platform-admin/rpc";
import { assertUuid } from "@/lib/platform-admin/validation";
import { getSupportEmailConfig, sendSupportEmail, supportEmailReady } from "@/lib/support-email";
import { supportEmailAccessUrl } from "@/lib/support-email-access";
import { supportEmail, supportText, supportUuid } from "@/lib/support-rules";
import { supportServiceClient } from "@/lib/support-server";

type RecordVersion = { id: string; updated_at: string };
export type ListingResolution = {
  requestId: string; locationId: string; version: string;
  thread: (RecordVersion & { customer_email: string }) | null;
  reports: RecordVersion[]; body: string; resolution: string; reason: string;
  confirm: true; resume?: boolean;
};
export type ResolutionResult = { ok: boolean; message: string; recovery?: "check" | "finish" | "refresh" | "edit" };
type Reservation = { should_send: true; status: "sending"; id: string; name: string; to: string; subject: string; body: string }
  | { should_send: false; status: "missing" | "sent" | "failed" | "unknown" | "sending" | "resolved" };

function stamp(value: string) {
  if (typeof value !== "string" || value.length > 64 || !Number.isFinite(Date.parse(value))) {
    throw new Error("Review the latest version of each selected record.");
  }
  return value;
}

function parameters(input: ListingResolution, permissions: readonly string[]) {
  if (input?.confirm !== true || !Array.isArray(input.reports) || input.reports.length > 21 ||
      (!input.thread && !input.reports.length) || (input.resume && !input.thread)) {
    throw new Error("Select the records and confirm the preview.");
  }
  const required = [
    ...(input.thread ? [P.inboxRead, P.inboxManage, P.inboxReply] : []),
    ...(input.reports.length ? [P.reportsRead, P.reportsResolve] : []),
  ];
  if (required.some(permission => !permissions.includes(permission))) throw new Error("Your role cannot complete this selection.");
  const reports = input.reports.map(row => ({ id: assertUuid(row.id), updated_at: stamp(row.updated_at) }));
  if (new Set(reports.map(row => row.id.toLowerCase())).size !== reports.length) throw new Error("Choose each report once.");
  const reason = supportText(input.reason, "Internal reason", 1000);
  const resolution = reports.length ? supportText(input.resolution, "Report resolution", 5000) : null;
  if (reason.length < 3 || (resolution && resolution.length < 3)) throw new Error("Use at least three characters for the resolution and internal reason.");
  const recipient = input.thread ? supportEmail(input.thread.customer_email) : null;
  if (recipient && /[,;:]/.test(recipient)) throw new Error("Select a conversation with one valid email address.");
  return {
    p_salon_id: assertUuid(input.locationId), p_version: supportText(input.version, "Listing version", 256),
    p_request_id: supportUuid(input.requestId), p_thread_id: input.thread ? assertUuid(input.thread.id) : null,
    p_expected_at: input.thread ? stamp(input.thread.updated_at) : null, p_recipient: recipient,
    p_body: input.thread ? supportText(input.body, "Reply", 5000) : null,
    p_reports: reports, p_resolution: resolution, p_reason: reason,
  };
}

const unknown: ResolutionResult = {
  ok: false, recovery: "check",
  message: "Delivery is unconfirmed. Check the Inbox delivery history before finishing. No further email will be sent here.",
};

export async function resolveListingAction(input: ListingResolution): Promise<ResolutionResult> {
  const actor = await requirePlatformAdmin(P.locationsRead);
  let args: ReturnType<typeof parameters>;
  try { args = parameters(input, actor.permissions); }
  catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Review your selection.", recovery: "edit" };
  }
  const threadId = args.p_thread_id;
  const run = (phase: "prepare" | "finish" | "reports") =>
    callPlatformAdminRpc<Reservation>("admin_resolve_listing", { ...args, p_phase: phase });
  let stage: "validate" | "sending" | "accepted" | "checking" = input.resume ? "checking" : "validate";
  try {
    if (threadId && !input.resume) {
      const config = await getSupportEmailConfig();
      if (!supportEmailReady(config)) {
        return { ok: false, recovery: "edit", message: "Support email is not connected. Configure it in Settings or resolve the selected reports without an email." };
      }
      const accessUrl = supportEmailAccessUrl(threadId);
      const service = supportServiceClient();
      const reply = await run("prepare");
      if (reply.should_send) {
        stage = "sending";
        if (reply.id !== args.p_request_id || reply.to !== args.p_recipient || reply.body !== args.p_body) return unknown;
        const outcome = await sendSupportEmail(config, {
          ...reply, body: reply.body + "\n\nReference: " + threadId + "\nOpen this support conversation (private link, valid for 24 hours):\n" + accessUrl,
        });
        const saved = await service.rpc("finish_support_reply", {
          p_message_id: reply.id, p_actor_id: actor.userId, p_status: outcome.status,
          p_provider_id: outcome.providerId ?? null, p_failure_reason: outcome.reason ?? null,
        });
        if (saved.error || outcome.status === "unknown") return unknown;
        if (outcome.status === "failed") return {
          ok: false, recovery: "refresh", message: "The email service rejected the reply. Nothing was resolved. Check the Inbox and refresh before trying again.",
        };
      } else if (reply.status !== "sent" && reply.status !== "resolved") {
        if (reply.status === "failed") return { ok: false, recovery: "refresh", message: "The earlier email failed. Refresh the Inbox before starting a new reply." };
        return unknown;
      }
      stage = "accepted";
    }
    // The finish RPC always checks the trusted receipt. It cannot create a
    // reservation, including when a previous Server Action response was lost.
    const result = await run(threadId ? "finish" : "reports");
    if (result.status === "missing" || result.status === "failed") return {
      ok: false, recovery: "refresh", message: "No accepted reply was found. Check the Inbox and refresh before trying again.",
    };
    if (result.status !== "resolved") return unknown;
    const count = args.p_reports.length;
    const reports = count ? count + (count === 1 ? " report resolved." : " reports resolved.") : "";
    return { ok: true, message: threadId
      ? "Email accepted by the provider. Inbox conversation resolved." + (reports ? " " + reports : "")
      : reports + " No email sent." };
  } catch (error) {
    if (stage === "sending") return unknown;
    const detail = error instanceof Error && /^(This |You |Your |Invalid |The |Support |Unable |A reason)/.test(error.message)
      ? error.message : "Check the latest records before continuing.";
    if (stage === "accepted" || stage === "checking") {
      return { ok: false, recovery: "finish", message: (stage === "accepted" ? "Email accepted. " : "") +
        "Resolution could not be confirmed. " + detail + " Retry the resolution only, or review the records separately." };
    }
    return { ok: false, message: detail, recovery: "refresh" };
  } finally {
    revalidatePath("/admin");
    revalidatePath("/admin/locations/" + args.p_salon_id);
    if (threadId) {
      revalidatePath("/admin/inbox");
      revalidatePath("/admin/inbox/" + threadId);
    }
    revalidatePath("/admin/reports");
    for (const report of args.p_reports) revalidatePath("/admin/reports/" + report.id);
    revalidatePath("/support");
  }
}
