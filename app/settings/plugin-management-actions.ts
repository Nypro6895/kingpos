"use server";

import { revalidatePath } from "next/cache";
import { withMarketTarget } from "@/lib/market-target-context";
import { setServiceRelayPlugin } from "@/app/service-relay/actions";
import { vietnamesePluginState } from "@/lib/vietnamese-plugin";
import type { VietnamesePluginState } from "@/types/vietnamese-plugin";

export async function setPhoneCheckinSettings(salonId: string, installed: boolean) {
  try {
    if (typeof installed !== "boolean") throw new Error("Invalid Phone Checkin settings.");
    return await withMarketTarget(salonId, async () => {
      const result = await setServiceRelayPlugin(installed);
      if (!result.error) revalidatePath("/settings");
      return result;
    });
  } catch (error) { return { error: error instanceof Error ? error.message : "Phone Checkin could not be updated." }; }
}

export async function loadVietnamesePluginSettings(salonId: string): Promise<{state?: VietnamesePluginState; error?: string}> {
  try { return await withMarketTarget(salonId, async () => ({ state: await vietnamesePluginState(salonId) })); }
  catch (error) { return { error: error instanceof Error ? error.message : "Vietnamese plugin could not load." }; }
}
