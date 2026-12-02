import "server-only";
import { marketPluginContext } from "@/lib/market-plugins";
import { normalizeCheckinReceiptPrintSettings, validateCheckinReceiptPrintSettings } from "@/lib/checkin-receipt-settings";
import type { CheckinReceiptPrintSettings } from "@/types/checkin-receipt";

export async function loadCheckinReceiptPrintSettings(salonId: string): Promise<CheckinReceiptPrintSettings> {
  const scope = await marketPluginContext(salonId);
  const { data, error } = await scope.client.from("checkin_receipt_print_settings").select("settings").eq("salon_id", scope.salonId).maybeSingle();
  if (error) throw new Error("Receipt settings require the latest database update. Please retry after the update.");
  return normalizeCheckinReceiptPrintSettings(data?.settings);
}

export async function saveCheckinReceiptPrintSettings(salonId: string, input: unknown): Promise<CheckinReceiptPrintSettings> {
  const scope = await marketPluginContext(salonId);
  const settings = validateCheckinReceiptPrintSettings(input);
  const { data, error } = await scope.client.rpc("save_checkin_receipt_print_settings", { p_salon: scope.salonId, p_settings: settings });
  if (error || !data) throw new Error("Receipt settings could not be saved. Reload and try again.");
  return normalizeCheckinReceiptPrintSettings(data);
}
