import "server-only";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseCustomerDisplaySubmission } from "@/lib/customer-visits";
import { normalizePhoneForIdentity } from "@/lib/phone-normalization";
import { getPosLiveDraft } from "@/app/pos/actions";
import { broadcastPosStaffChange } from "@/lib/pos-staff-realtime-server";
import { readReportedCheckInAttempt, type ReportedCheckInAttemptResult, type ReportedCheckInCompleteResult, type ReportedCheckInInput, type ReportedCheckInOperation } from "./reported-check-in-types";

const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const unavailable = { ok: false as const, code: "approval_unavailable", error: "This check-in request is no longer available." };

/** The caller supplies its original display capability, or the paired server resolves it. */
export async function runReportedCheckInApproval(operation: ReportedCheckInOperation, input: ReportedCheckInInput, token: string): Promise<ReportedCheckInAttemptResult | ReportedCheckInCompleteResult> {
  if (!input || !["begin", "read", "cancel", "complete", "name"].includes(operation) || typeof token !== "string" || !token.trim() || token.length > 512) return unavailable;
  if (operation === "begin" ? typeof input.requestId !== "string" || !uuid.test(input.requestId) : typeof input.attemptId !== "string" || !uuid.test(input.attemptId)) return unavailable;
  const phone = typeof input.phone === "string" ? normalizePhoneForIdentity(input.phone) : null;
  if ((operation === "begin" || operation === "complete" || operation === "name") && (!phone || !/^\+[1-9]\d{9,14}$/.test(phone))) return unavailable;
  if (operation === "name" && (typeof input.name !== "string" || !input.name.trim() || input.name.length > 80)) return unavailable;
  try {
    const client = createSupabaseServerClient();
    if (!client) return { ok: false, error: "Unable to connect. Please try again." };
    const name = operation === "begin" ? "begin_reported_check_in_approval" : operation === "read" ? "read_reported_check_in_approval" : operation === "cancel" ? "cancel_reported_check_in_approval" : operation === "name" ? "complete_reported_check_in_name" : "complete_reported_check_in_approval";
    const args = { p_token: token, ...(operation === "begin" ? { p_phone: phone, p_request: input.requestId } : { p_attempt: input.attemptId }), ...(operation === "complete" || operation === "name" ? { p_phone: phone } : {}), ...(operation === "name" ? { p_name: input.name!.trim() } : {}) };
    const { data, error } = await client.rpc(name, args);
    if (error) return { ok: false, error: "Unable to connect. Please try again." };
    if (!data || typeof data !== "object") return unavailable;
    if (data.ok !== true) return { ok: false, code: typeof data.code === "string" ? data.code : undefined, error: typeof data.message === "string" ? data.message : unavailable.error };
    if (operation !== "complete" && operation !== "name") {
      const attempt = readReportedCheckInAttempt(data.attempt);
      return attempt ? { ok: true, attempt } : unavailable;
    }
    // Parse the original canonical visit payload. Never re-submit the phone to
    // manufacture another visit after an app approval or a lost response.
    if (data.mode !== "check_in") return unavailable;
    const result = parseCustomerDisplaySubmission(data);
    if (!result.ok || result.mode !== "check_in" || !result.visit) return unavailable;
    for (const path of ["/pos", "/pos/portable", "/staff/today", "/bookings"]) revalidatePath(path);
    after(async () => {
      const draft = await getPosLiveDraft(token);
      if (draft.ok && draft.data?.salon_id) await broadcastPosStaffChange(draft.data.salon_id, "waiting");
    });
    return { ok: true, data: { mode: "check_in", state: result.state ?? "checked_in", visit: result.visit } };
  } catch { return { ok: false, error: "Unable to connect. Please try again." }; }
}
