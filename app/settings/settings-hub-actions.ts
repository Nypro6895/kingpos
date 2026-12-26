"use server";
import { getCurrentBusinessContext, isOwnerMembership } from "@/lib/current-context";
import { resolveSettingsTarget } from "@/lib/settings-target-context";
import { hasPermissionForRender } from "@/lib/permissions";
import type { getSalonOwnerRoster } from "@/lib/owner-transfer";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";

export async function loadSettingsHub() {
  const context = await getCurrentBusinessContext();
  if (!context.user) throw new Error("Sign in to open Settings.");
  const client = await createAuthenticatedSupabaseServerClient();
  if (!client) throw new Error("Your session is unavailable.");
  const ids = [...new Set([...context.availableManageSalons, ...context.availableStaffSalons].map(s => s.id))];
  const result = ids.length ? await client.from("salon_settings").select("salon_id,business_name,address_line1,city,state").in("salon_id", ids) : {data:[],error:null};
  if (result.error) throw new Error(result.error.message);
  const identity = (id: string, fallback: string) => {
    const row = result.data?.find(r => r.salon_id === id);
    return {name:row?.business_name || fallback,address:[row?.address_line1,row?.city,row?.state].filter(Boolean).join(", ")};
  };
  const managed = await Promise.all(context.availableManageSalons.map(async salon => {
    const target = await resolveSettingsTarget(salon.id,"manage");
    const owner = isOwnerMembership(target.currentMembership);
    // resolveSettingsTarget loads this membership's current grants, not the
    // active workspace's. Ownership reads its own protected roster on entry.
    const permissions = ["salon_settings.view","salon_profile.view","services.view","booking.view","booking.manage","staff.view","staff.manage","payroll.view","payroll.manage","tickets.view","tickets.manage"]
      .map(code => [code, hasPermissionForRender(code, target)] as const);
    // Preserve the existing wire shape for previously installed clients.
    const owners: Awaited<ReturnType<typeof getSalonOwnerRoster>>["owners"] = [], ownersError: string | null = null;
    return {id:salon.id,accountId:salon.account_id,...identity(salon.id,salon.name),status:salon.status,owner,role:target.currentWorkspace?.roleLabel ?? "Manager",permissions:Object.fromEntries(permissions),owners,ownersError};
  }));
  const staff = context.availableStaffSalons.map(s=>({id:s.id,accountId:s.account_id,...identity(s.id,s.name),status:s.status}));
  const hasBusinessWorkspace = context.workspaceOptions.some(workspace => workspace.type === "salon");
  const activeWorkspace = context.currentSalon && (context.salonMode === "manage" || context.salonMode === "staff")
    ? {salonId:context.currentSalon.id,mode:context.salonMode}
    : null;
  return {managed,staff,hasBusinessWorkspace,activeWorkspace,accounts:context.availableAccounts.map(a=>({id:a.id,name:a.name,canCreate:context.accountMemberships.some(m=>m.account_id===a.id && m.status==="active" && isOwnerMembership(m))}))};
}
export type SettingsHubIndex = Awaited<ReturnType<typeof loadSettingsHub>>;
