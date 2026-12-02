"use server";

import { revalidatePath } from "next/cache";
import { marketPluginContext } from "@/lib/market-plugins";
import { withMarketTarget } from "@/lib/market-target-context";
import { checkinReceiptSubscription } from "@/lib/checkin-receipt-subscription";
import { loadCheckinReceiptPrintSettings, saveCheckinReceiptPrintSettings } from "@/lib/checkin-receipt-settings-server";
import { validateCheckinReceiptPrintSettings } from "@/lib/checkin-receipt-settings";
import type { CheckinReceiptPrintSettings } from "@/types/checkin-receipt";

type ReceiptSettingsResult = { settings?: CheckinReceiptPrintSettings; active?: boolean; error?: string };

export async function loadCheckinReceiptSettingsAction(salonId: string): Promise<ReceiptSettingsResult> {
  try {
    return await withMarketTarget(salonId, async () => {
      const scope = await marketPluginContext(salonId);
      const [settings, access] = await Promise.all([
        loadCheckinReceiptPrintSettings(scope.salonId),
        checkinReceiptSubscription(scope.salonId),
      ]);
      return { settings, active: access.active };
    });
  } catch (error) { return { error: error instanceof Error ? error.message : "Receipt settings could not load." }; }
}

export async function saveCheckinReceiptSettingsAction(salonId: string, input: unknown): Promise<ReceiptSettingsResult> {
  try {
    return await withMarketTarget(salonId, async () => {
      const scope = await marketPluginContext(salonId);
      const settings = validateCheckinReceiptPrintSettings(input);
      const access = await checkinReceiptSubscription(scope.salonId);
      if (settings.enabled && !access.active) throw new Error("Activate Check-in Receipt in Market before turning printing on.");
      const saved = await saveCheckinReceiptPrintSettings(scope.salonId, settings);
      revalidatePath("/settings");
      return { settings: saved, active: access.active };
    });
  } catch (error) { return { error: error instanceof Error ? error.message : "Receipt settings could not save." }; }
}
