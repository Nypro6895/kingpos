"use server";

import { revalidatePath } from "next/cache";
import { getCurrentBusinessContext, isOwnerMembership, type CurrentBusinessContext } from "@/lib/current-context";
import { getCurrentSalonBookingSetup } from "@/lib/booking-setup";
import { getCurrentSalonSetting, updateCurrentSalonSetting } from "@/lib/salon-settings";
import { getCurrentSalonOperatingHoursSettings } from "@/lib/salon-operating-status";
import { getCurrentSalonProfileIdentitySettings, getSalonProfileMediaUrl, isValidSalonProfileId, updateCurrentSalonProfileIdentityMedia } from "@/lib/salon-profile";
import { getPublicBookingReadiness } from "@/lib/public-booking";
import { runWithReadContext } from "@/lib/read-context-scope";
import { salonSetupReadiness, type SetupBooking } from "@/lib/salon-setup-readiness";
import { withSettingsTarget } from "@/lib/settings-target-context";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";

async function withOwner<T>(id: string, run: (context: CurrentBusinessContext) => Promise<T>) {
  if (typeof id !== "string" || !isValidSalonProfileId(id)) throw new Error("Choose a salon to continue.");
  return withSettingsTarget(id, async () => {
    const context = await getCurrentBusinessContext();
    if (!context.user || context.currentSalon?.id !== id || context.salonMode !== "manage" || !isOwnerMembership(context.currentMembership)) {
      throw new Error("Only the salon owner can complete setup.");
    }
    if (context.currentSalon.status !== "active") throw new Error("Open Salon status & closure to review this location.");
    return run(context);
  }, "manage");
}

async function readStatus(context: CurrentBusinessContext) {
  const salonId = context.currentSalon!.id;
  const db = await createAuthenticatedSupabaseServerClient();
  if (!db) throw new Error("Salon settings are unavailable.");
  const [{ setting }, setup, hours, saved] = await Promise.all([
    getCurrentSalonSetting(context), getCurrentSalonBookingSetup(context), getCurrentSalonOperatingHoursSettings(context),
    db.from("booking_settings").select("timezone_iana,booking_enabled,online_booking_visible,guest_booking_enabled,slot_interval_minutes,default_cleanup_buffer_minutes")
      .eq("salon_id", salonId).maybeSingle<SetupBooking>(),
  ]);
  if (!setting || saved.error || setup.salonId !== salonId || setting.salon_id !== salonId) throw new Error("Could not read salon setup. Try again.");
  const [identity, profile, bookingLive] = await Promise.all([
    getCurrentSalonProfileIdentitySettings(context),
    setting.public_discovery_enabled ? db.rpc("salon_profile_public_salon_exists", { target_salon_id: salonId }) : { data: false, error: null },
    setting.public_discovery_enabled ? getPublicBookingReadiness(salonId) : false,
  ]);
  if (profile.error) throw new Error("Could not check the public profile. Try again.");
  const profileLive = profile.data === true;
  const progress = salonSetupReadiness({ setting, salonStatus: context.currentSalon!.status, setup, hours,
    booking: saved.data, profileLive, bookingLive });
  const logoPath = identity.public_profile_logo_path, coverPath = identity.public_profile_cover_path;
  return {
    ...progress, salonId, name: setting.business_name, phone: setting.phone,
    address: [setting.address_line1, setting.address_line2, setting.city, [setting.state, setting.postal_code].filter(Boolean).join(" ")].filter(Boolean).join(", "),
    description: setting.business_description, weeklyHours: hours.weeklyHours, published: setting.public_discovery_enabled,
    profileLive, bookingLive, logoPath, coverPath, logoUrl: getSalonProfileMediaUrl(logoPath), coverUrl: getSalonProfileMediaUrl(coverPath),
  };
}

export async function loadSalonSetupStatus(salonId: string) {
  return runWithReadContext(() => withOwner(salonId, readStatus));
}

export async function finishSalonSetup(salonId: string, input: {
  publish: boolean; originalPublished: boolean;
  media: Partial<Record<"cover" | "logo", { path: string; previous: string | null }>>;
}) {
  return withOwner(salonId, async context => {
    if (input?.publish !== true) throw new Error("Confirm public visibility before finishing setup.");
    const before = await readStatus(context);
    if (before.published !== input.originalPublished) throw new Error("Profile visibility changed. Reload setup before publishing.");
    if (!before.checks.slice(0, 4).every(Boolean)) return before;
    for (const kind of ["cover", "logo"] as const) {
      const update = input.media?.[kind];
      if (!update) continue;
      const previous = kind === "logo" ? before.logoPath : before.coverPath;
      if (previous === update.path) continue; // A retry must not detach an already saved image.
      if (previous !== update.previous || typeof update.path !== "string" || !update.path.trim()) throw new Error("Profile photos changed. Reload setup.");
      await updateCurrentSalonProfileIdentityMedia({ kind, path: update.path }, context);
    }
    if (!before.published) {
      const { setting } = await getCurrentSalonSetting(context);
      if (!setting || setting.public_discovery_enabled || setting.business_name !== before.name) throw new Error("Salon information changed. Reload setup.");
      await updateCurrentSalonSetting({ ...setting, public_discovery_enabled: true }, context);
    }
    revalidatePath("/explore");
    revalidatePath("/explore/salons/" + salonId);
    revalidatePath("/book/" + salonId);
    revalidatePath("/settings");
    return readStatus(context);
  });
}
