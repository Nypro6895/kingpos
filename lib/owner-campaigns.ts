import "server-only";
import { advertisingClient } from "@/lib/explore-advertising";
import { normalizeOwnerCampaignSettings } from "@/lib/owner-campaign-rules";
import { getCurrentBusinessContext, isOwnerMembership, isSalonManageContext } from "@/lib/current-context";
import type { OwnerCampaign, OwnerCampaignSettings } from "@/types/owner-campaign";

export async function requireCampaignOwner(requireInstalled = true) {
  const context = await getCurrentBusinessContext();
  if (!context.user || context.user.status !== "active" || context.currentAccount?.status !== "active" || !context.currentSalon || !isSalonManageContext(context) || !isOwnerMembership(context.currentMembership) || context.currentSalon.status !== "active") throw new Error("Switch to your owner workspace to manage campaigns.");
  const client = advertisingClient();
  if (requireInstalled) {
    const {data,error} = await client.rpc("campaign_plugin_installed",{p_salon:context.currentSalon.id});
    if(error || !data) throw new Error("Add Campaigns from Market to get started.");
  }
  return { context, client, salonId: context.currentSalon.id, userId: context.user.id };
}
export async function ownerCampaignSettings() {
  const { data, error } = await advertisingClient().from("owner_campaign_settings").select("config,version").eq("id", true).single();
  if (error) throw new Error("Campaigns are being prepared. Please try again later.");
  return {...normalizeOwnerCampaignSettings(data.config),version:Number(data.version)};
}

/** Server-only composition after the caller's fresh Owner/installation gate.
 * Public actions still acquire their own authority; page history/active reads
 * can share the same verified owner and settings without repeating both. */
export async function readOwnerCampaigns(owner: Awaited<ReturnType<typeof requireCampaignOwner>>, settings: OwnerCampaignSettings, offset = 0, activeOnly = false) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) throw new Error("Reopen campaign history.");
  let query = owner.client.from("owner_campaigns").select("*").eq("salon_id", owner.salonId);
  if (activeOnly) query = query.or("status.in.(awaiting_payment,pending_review,running,paused),and(status.eq.completed,owner_paused_at.not.is.null)");
  const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + 49);
  if (error) throw new Error("Your campaigns could not load. Please try again.");
  return { settings, campaigns: (data ?? []) as OwnerCampaign[], hasMore: data?.length === 50 };
}
