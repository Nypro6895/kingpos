"use server";

import { revalidatePath } from "next/cache";
import { getCurrentBusinessContext, isOwnerMembership } from "@/lib/current-context";
import { requirePermission } from "@/lib/permissions";
import { withSettingsTarget } from "@/lib/settings-target-context";
import { initializeAcceptedStaffProfileDefaults } from "@/lib/staff-salon-connections";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import type { StaffLinkCodeCandidate, StaffLinkCodeReceipt } from "@/types/staff-salon-connection";

type CodeResult<T> = { ok: true; data: T } | {
  ok: false;
  error: string;
  reason?: "invalid" | "expired" | "locked" | "unavailable";
};

const unsigned = "Sign in to connect a staff profile.";
const loadFailure = "Could not load staff connections. Try again.";
const codeFailure = "Could not open this staff link code. Try again.";
const invalidCode = "This code could not be used. Check it or ask the salon owner for a new code.";
const missingContact = "Add a valid email or phone to this staff profile before creating a link code.";
const unavailableCode = "This link code is no longer available. Create a new code in Staff.";
const issueGuidance = new Set([
  missingContact,
  "More than one staff profile uses this contact. Correct the contact information in Staff first.",
  "This email and phone match different accounts. Correct the contact information in Staff first.",
  "This account is already linked to an active staff profile in this salon.",
  "A pending staff connection already exists. Review it in Staff first.",
]);
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

function isId(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}

function receivedReceipt(value: unknown): value is StaffLinkCodeReceipt {
  if (!value || typeof value !== "object") return false;
  const { requestId, code, expiresAt } = value as Partial<StaffLinkCodeReceipt>;
  return isId(requestId) && typeof code === "string" && /^\d{6}$/.test(code) &&
    typeof expiresAt === "string" && Number.isFinite(Date.parse(expiresAt));
}

function receivedCandidate(value: unknown): value is StaffLinkCodeCandidate {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<StaffLinkCodeCandidate>;
  return isId(candidate.staffId) && isId(candidate.salonId) &&
    typeof candidate.salonName === "string" && typeof candidate.staffName === "string" &&
    (candidate.requestId === null || isId(candidate.requestId));
}

async function staffCodeForManager(salonId: string, targetId: string, issue?: { rotate: boolean }): Promise<CodeResult<StaffLinkCodeReceipt>> {
  if (!isId(salonId) || !isId(targetId)) return { ok: false, error: codeFailure };
  try {
    return await withSettingsTarget(salonId, async () => {
      const context = await getCurrentBusinessContext();
      if (!isOwnerMembership(context.currentMembership)) return { ok: false, error: codeFailure };
      await requirePermission("staff.manage", context);
      const client = await createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true });
      if (!client) return { ok: false, error: unsigned };
      const { data, error } = issue
        ? await client.rpc("staff_link_code_issue", { p_salon_id: salonId, p_staff_id: targetId, p_rotate: issue.rotate })
        : await client.rpc("staff_link_code_view", { p_salon_id: salonId, p_request_id: targetId });
      if (issue && error?.message && issueGuidance.has(error.message)) return { ok: false, error: error.message };
      if (!issue && error?.message === unavailableCode) return { ok: false, error: unavailableCode, reason: "expired" };
      if (error || !receivedReceipt(data)) return { ok: false, error: codeFailure };
      if (issue) revalidatePath("/settings");
      return { ok: true, data: { requestId: data.requestId, code: data.code, expiresAt: data.expiresAt } };
    }, "manage");
  } catch {
    return { ok: false, error: codeFailure };
  }
}

export async function issueStaffLinkCode(salonId: string, staffId: string, rotate = false) {
  return staffCodeForManager(salonId, staffId, { rotate: rotate === true });
}

export async function viewStaffLinkCode(salonId: string, requestId: string) {
  return staffCodeForManager(salonId, requestId);
}

export async function listStaffLinkCodeCandidates(): Promise<CodeResult<StaffLinkCodeCandidate[]>> {
  try {
    const client = await createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true });
    if (!client) return { ok: false, error: unsigned };
    const { data, error } = await client.rpc("staff_link_code_candidates");
    if (error || !Array.isArray(data)) return { ok: false, error: loadFailure, reason: "unavailable" };
    return { ok: true, data: data.filter(receivedCandidate).map(({ staffId, salonId, salonName, staffName, requestId }) => (
      { staffId, salonId, salonName, staffName, requestId }
    )) };
  } catch {
    return { ok: false, error: loadFailure, reason: "unavailable" };
  }
}

export async function acceptStaffLinkCode(staffId: string, code: string): Promise<CodeResult<{ staffId: string; salonId: string }>> {
  if (!isId(staffId) || typeof code !== "string" || !/^\d{6}$/.test(code)) {
    return { ok: false, error: invalidCode, reason: "invalid" };
  }
  try {
    const client = await createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true });
    if (!client) return { ok: false, error: unsigned };
    const { data, error } = await client.rpc("staff_link_code_accept", { p_staff_id: staffId, p_code: code });
    if (error) return { ok: false, error: loadFailure, reason: "unavailable" };
    if (data?.ok !== true || data.staff_id !== staffId || !isId(data.salon_id)) {
      if (data?.reason === "expired") return { ok: false, error: "This code has expired. Ask the salon owner for a new code.", reason: "expired" };
      if (data?.reason === "locked") return { ok: false, error: "Too many attempts. Wait before trying again.", reason: "locked" };
      return { ok: false, error: invalidCode, reason: "invalid" };
    }

    // The connection is already committed. Cosmetic defaults must not make it look as if it failed.
    await initializeAcceptedStaffProfileDefaults(client, {
      status: "accepted",
      staff_id: staffId,
      salon_id: data.salon_id,
    });
    revalidatePath("/staff/connections");
    revalidatePath("/my-place");
    revalidatePath("/", "layout");
    return { ok: true, data: { staffId, salonId: data.salon_id } };
  } catch {
    return { ok: false, error: loadFailure, reason: "unavailable" };
  }
}
