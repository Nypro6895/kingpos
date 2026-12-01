"use server";
import { withSettingsTarget } from "@/lib/settings-target-context";


import { getCurrentBusinessContext, isSalonManageContext } from "@/lib/current-context";
import { requirePermission } from "@/lib/permissions";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { broadcastPosStaffChange } from "@/lib/pos-staff-realtime-server";

export async function deleteUnusedRecordAction(kind: "staff" | "services", id: string | string[], expectedSalonId?: string, confirmLinked = false) {
 return withSettingsTarget(expectedSalonId, async () => {
  try {
    const ids = Array.isArray(id) ? id : [id];
    if (!['staff', 'services'].includes(kind) || ids.length === 0 || ids.length > 500 || (kind === 'staff' && ids.length !== 1) || ids.some(value => typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))) {
      throw new Error("Invalid record.");
    }
    const context = await getCurrentBusinessContext();
    if (!context.user || !isSalonManageContext(context) || !context.currentSalon) {
      throw new Error("Open a Business salon workspace before deleting.");
    }
    await requirePermission(`${kind}.manage`, context);
    const supabase = await createAuthenticatedSupabaseServerClient();
    if (!supabase) throw new Error("This feature is temporarily unavailable.");
    if (expectedSalonId && expectedSalonId !== context.currentSalon.id) throw new Error("The selected salon changed. Reload services before deleting.");
    if (kind === "services") {
      const { data, error } = await supabase.rpc("delete_services_catalog", {
        p_salon_id: context.currentSalon.id, p_ids: [...new Set(ids)], p_confirm: confirmLinked,
      });
      if (error) throw new Error(error.code === "42501" ? "You do not have permission to delete services." : "Services could not be deleted. Refresh and try again.");
      if (!confirmLinked || data?.requires_confirmation) return { ok: false as const, requiresConfirmation: true, bookingCount: Number(data?.booking_count ?? 0), message: "Confirm deletion of the selected services." };
      if (!data?.ok) throw new Error("Services could not be deleted. Refresh and try again.");
      for (const path of ["/services", "/settings", "/salon-profile", "/explore", "/bookings", "/pos", `/book/${context.currentSalon.id}`]) revalidatePath(path);
      try { await broadcastPosStaffChange(context.currentSalon.id, "catalog"); }
      catch { console.error("Service deletion succeeded but catalog broadcast failed."); }
      return { ok: true as const, serviceIds: ids };
    }
    const { error } = await supabase.rpc("delete_unused_salon_record", {
      p_kind: kind, p_id: ids[0], p_salon_id: context.currentSalon.id,
    });
    if (error) {
      if (error.code === "23503") {
        if (error.details === "financial_history") throw new Error("Cannot delete: recorded payments, earnings, or payroll must be preserved. Hide this record instead.");
        if (error.details === "booking_history") throw new Error("Cannot delete: this record is used by a booking. Cancel or reassign pending bookings first; hide records needed for completed booking history.");
        throw new Error("Cannot delete: this record is used by a POS session or protected history. Finish or remove draft work first, or hide this record.");
      }
      if (error.code === "42501") throw new Error("You do not have permission to delete this record.");
      throw new Error("Could not delete this record. Refresh and try again.");
    }
    for (const path of ["/staff", "/services", "/settings", "/salon-profile", "/explore", "/bookings", "/pos", `/book/${context.currentSalon.id}`]) revalidatePath(path);
    if (kind === "staff") await broadcastPosStaffChange(context.currentSalon.id, "staff");
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, message: error instanceof Error ? error.message : "Could not delete this record." };
  }

 }, "manage");
}
