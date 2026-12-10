"use server";

import { revalidatePath } from "next/cache";
import { getCurrentBusinessContext } from "@/lib/current-context";
import { hasPermission } from "@/lib/permissions";
import { SALON_SETTING_PERMISSIONS } from "@/lib/salon-settings";
import { withSettingsTarget } from "@/lib/settings-target-context";
import { getPublicSalonOperatingHours, getCurrentSalonOperatingHoursSettings, updateCurrentSalonOperatingHours } from "@/lib/salon-operating-status";
import type { UpdateSalonOperatingHoursInput } from "@/types/salon-operating-status";

async function currentSalon(salonId:string) {
  const context=await getCurrentBusinessContext();
  if(!context.user || context.currentSalon?.id!==salonId) throw new Error("Open this profile from its salon workspace.");
  return context;
}
export async function loadProfileOperatingHours(salonId:string, fromSettings = false) {
  if (fromSettings) return withSettingsTarget(salonId, () => readOperatingHours(salonId), "manage");
  return readOperatingHours(salonId);
}

async function readOperatingHours(salonId: string) {
  try {
    const context=await currentSalon(salonId);
    const [settings,canManage]=await Promise.all([getCurrentSalonOperatingHoursSettings(context),hasPermission(SALON_SETTING_PERMISSIONS.manage,context)]);
    return {settings,canManage,error:null};
  } catch(error) {return {settings:null,canManage:false,error:error instanceof Error?error.message:"Could not load hours."};}
}
export async function loadVisibleProfileHours(salonId: string) {
  try {
    const settings = await getPublicSalonOperatingHours(salonId);
    if (settings) return { settings, error: null };
    const context = await currentSalon(salonId);
    return { settings: await getCurrentSalonOperatingHoursSettings(context), error: null };
  } catch { return { settings: null, error: "Could not load operating hours. Please try again." }; }
}
// Previously installed app bundles can still call this. The current UI edits
// weekly hours in Settings.
export async function saveProfileOperatingHours(salonId: string, input: UpdateSalonOperatingHoursInput) {
  try {
    const context = await currentSalon(salonId);
    if (!await hasPermission(SALON_SETTING_PERMISSIONS.manage, context)) {
      throw new Error("You do not have permission to change salon hours.");
    }
    await updateCurrentSalonOperatingHours(input);
    for (const path of ["/settings", "/salon-settings", "/salon-profile", "/explore", `/explore/salons/${salonId}`]) {
      revalidatePath(path);
    }
    return { ok: true, error: null };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not save hours." };
  }
}

type StatusOverride = import("@/types/salon-operating-status").SalonStatusOverride;

export async function saveProfileStatusOverride(salonId: string, input: StatusOverride | null, fromSettings = false) {
  if (fromSettings) return withSettingsTarget(salonId, () => writeStatusOverride(salonId, input), "manage");
  return writeStatusOverride(salonId, input);
}

async function writeStatusOverride(salonId: string, input: StatusOverride | null) {
  try {
    const context = await currentSalon(salonId);
    if (!await hasPermission(SALON_SETTING_PERMISSIONS.manage, context)) throw new Error("You do not have permission to change salon hours.");
    const { createAuthenticatedSupabaseServerClient } = await import("@/lib/supabase/server");
    const { validateStatusOverride } = await import("@/lib/salon-status-override");
    const { getZonedLocalParts } = await import("@/lib/salon-operating-status-core");
    const settings = await getCurrentSalonOperatingHoursSettings(context);
    const value = validateStatusOverride(input, getZonedLocalParts(new Date(), settings.timeZone).date);
    const client = await createAuthenticatedSupabaseServerClient();
    if (!client) throw new Error("Could not save salon status.");
    const result = value ? await client.from("salon_status_overrides").upsert({ salon_id: salonId, mode: value.mode, starts_on: value.startsOn, reopens_on: value.reopensOn })
      : await client.from("salon_status_overrides").delete().eq("salon_id", salonId);
    if (result.error) throw new Error("Could not save salon status. Please try again.");
    for (const path of ["/salon-profile", "/salon-settings", "/settings", "/explore", `/explore/salons/${salonId}`]) revalidatePath(path);
    return { ok: true, error: null };
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : "Could not save salon status." }; }
}
