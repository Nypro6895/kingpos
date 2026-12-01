import "server-only";
import { marketPaidActive } from "@/lib/market-access";
import { membershipPluginAccess, membershipPluginActive, reylumiMembershipRuntime } from "@/lib/reylumi-membership-runtime";
import { cache } from "react";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import { EMPTY_VIETNAMESE_PLUGIN, type VietnamesePluginState } from "@/types/vietnamese-plugin";

export const vietnamesePluginState = cache(async (salonId: string | null): Promise<VietnamesePluginState> => {
  if (!salonId) return EMPTY_VIETNAMESE_PLUGIN;
  const client = await createAuthenticatedSupabaseServerClient();
  if (!client) return EMPTY_VIETNAMESE_PLUGIN;
  const { data, error } = await client.rpc("vietnamese_plugin_state", { p_salon: salonId });
  if (error) throw new Error("Vietnamese plugin could not load. Please try again later.");
  const membership = await reylumiMembershipRuntime(salonId);
  const member = membershipPluginActive(membership, "vietnamese-language");
  return {...EMPTY_VIETNAMESE_PLUGIN,...data,installed:membershipPluginAccess(membership, "vietnamese-language", Boolean(data?.installed)),active:membershipPluginAccess(membership, "vietnamese-language", Boolean(data?.installed && data?.active)),membership_until:member?membership.ends_at:null,paid:marketPaidActive(data)};
});
