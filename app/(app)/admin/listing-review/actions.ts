"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformAdmin } from "@/lib/platform-admin/auth";
import { callPlatformAdminRpc } from "@/lib/platform-admin/rpc";
import { assertUuid } from "@/lib/platform-admin/validation";
import { PLATFORM_ADMIN_PERMISSIONS as P } from "@/types/platform-admin";
import { canReadListing, isListingSource, type ListingSource } from "./model";
import type { AdminActionResult } from "../_components/action-form";

type Decision = { version: string; reason: string };
type VisibilityChange = Decision & {
  source: ListingSource; sourceId: string; salonId: string; action: "hide" | "restore"; verified: boolean;
};
type LinkChange = Decision & { threadId: string; salonId: string | null };

function expected(input: Decision) {
  if (typeof input.version !== "string" || !input.version.trim() || input.version.length > 256) {
    throw new Error("Refresh the listing before continuing.");
  }
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 3 || reason.length > 1000 || reason.includes("\0")) {
    throw new Error("Enter an internal reason between 3 and 1,000 characters.");
  }
  return { p_expected_version: input.version, p_reason: reason };
}

export async function updateListingVisibility(input: VisibilityChange): Promise<AdminActionResult> {
  const actor = await requirePlatformAdmin(P.locationsUpdateStatus);
  try {
    if (!isListingSource(input?.source) || !canReadListing(input.source, actor.permissions)
      || !actor.permissions.includes(P.locationsUpdateStatus) || (input.action !== "hide" && input.action !== "restore")
      || input.verified !== true) return { ok: false, message: "Verify the business and decision before continuing." };
    const salonId = assertUuid(input.salonId, "Business ID");
    const sourceId = assertUuid(input.sourceId);
    const result = await callPlatformAdminRpc<{ok: boolean}>("set_admin_listing_visibility", {
      p_source: input.source, p_source_id: sourceId, p_salon_id: salonId, p_action: input.action, ...expected(input),
    });
    if (!result?.ok) throw new Error("The change could not be confirmed. Refresh the listing to check its status.");
    revalidatePath("/explore");
    revalidatePath("/salon-profile");
    revalidatePath(`/explore/salons/${salonId}`);
    revalidatePath(`/admin/locations/${salonId}`);
    revalidatePath("/admin/audit");
    return { ok: true, message: input.action === "hide"
      ? "Hidden from Explore. Reports remain open until you resolve them."
      : "Listing restored to Explore. No email was sent." };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Could not confirm the change. Refresh to check." };
  }
}

export async function updateListingLink(input: LinkChange): Promise<AdminActionResult> {
  const actor = await requirePlatformAdmin(P.inboxManage);
  try {
    if (!canReadListing("thread", actor.permissions) || !actor.permissions.includes(P.inboxManage)) {
      return { ok: false, message: "You do not have permission to change this link." };
    }
    const threadId = assertUuid(input.threadId);
    const salonId = input.salonId === null ? null : assertUuid(input.salonId, "Business ID");
    const result = await callPlatformAdminRpc<{ok: boolean}>("set_admin_listing_link", {
      p_thread_id: threadId, p_salon_id: salonId, ...expected(input),
    });
    if (!result?.ok) throw new Error("The link could not be confirmed. Refresh to check.");
    revalidatePath(`/admin/inbox/${threadId}`);
    revalidatePath("/admin/audit");
    return { ok: true, message: salonId ? "Conversation linked to this business." : "Business unlinked. The original message is unchanged." };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Could not confirm the link. Refresh to check." };
  }
}
