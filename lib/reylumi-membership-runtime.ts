import "server-only";
import { cache } from "react";
import { marketServiceClient } from "@/lib/market-payments";
import { coalesceReadInFlight } from "@/lib/read-context-scope";

export type MembershipRuntime = {
  active: boolean;
  managed?: boolean;
  unavailable?: boolean;
  membership_id: string | null;
  ends_at: string | null;
  plugins: string[];
  balances: Array<{ resource: string; amount: number; balance: number; starts_at: string; ends_at: string }>;
};

const EMPTY: MembershipRuntime = { active: false, membership_id: null, ends_at: null, plugins: [], balances: [] };
const runtimeReadKey=Symbol("membership-runtime");

// React cache deduplicates this read within one server render. Entitlements must
// be read again on the next request so cancellation and expiry take effect.
export const reylumiMembershipRuntime = cache((salonId: string): Promise<MembershipRuntime> => coalesceReadInFlight(runtimeReadKey,salonId,async () => {
  try {
    const { data, error } = await marketServiceClient().rpc("reylumi_membership_runtime", { p_salon: salonId });
    if (!error && data?.active === false) return { ...EMPTY, managed: data.managed === true };
    if (error || !data || data.active !== true || typeof data.membership_id !== "string" || !data.membership_id || !data.ends_at || Date.parse(data.ends_at) <= Date.now()) return { ...EMPTY, unavailable: true };
    if (!Number.isFinite(Date.parse(data.ends_at)) || !Array.isArray(data.plugins) || !Array.isArray(data.balances)) return { ...EMPTY, unavailable: true };
    return data as MembershipRuntime;
  } catch {
    // A missing migration or unavailable membership service never creates new
    // access. An outage cannot restore a revoked membership through old paid flags.
    return { ...EMPTY, unavailable: true };
  }
}));

export function membershipPluginActive(state: MembershipRuntime, plugin: string, now = Date.now()) {
  return state.active && Boolean(state.ends_at && Date.parse(state.ends_at) > now) && state.plugins.includes(plugin);
}

export function membershipResourceBalance(state: MembershipRuntime, resource: string, now = Date.now()) {
  if (!state.active || !state.ends_at || !(Date.parse(state.ends_at) > now)) return 0;
  return state.balances.filter(item => item.resource === resource && Date.parse(item.starts_at) <= now && Date.parse(item.ends_at) > now)
    .reduce((sum, item) => sum + (Number.isSafeInteger(item.balance) && item.balance > 0 ? item.balance : 0), 0);
}

// Admin membership owns activation for enrolled salons, including after revocation.
// Financial subscription records remain unchanged; legacy salons keep their access.
export function membershipPluginAccess(state: MembershipRuntime, plugin: string, legacy: boolean) {
  if (state.unavailable) return false;
  return state.managed ? membershipPluginActive(state, plugin) : legacy || membershipPluginActive(state, plugin);
}
