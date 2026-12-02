"use server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { CheckinReceipt } from "@/types/checkin-receipt";
import { issueCheckinReceiptWithSettings } from "@/lib/checkin-receipt-issue";

export async function issueCheckinReceipt(token: string, visitId: string, reprint = false): Promise<{ receipt?: CheckinReceipt | null; error?: string }> {
  try {
    const client = createSupabaseServerClient();
    if (!client) throw new Error("Receipt service is unavailable.");
    if (typeof reprint !== "boolean") throw new Error("Invalid receipt request.");
    return { receipt: await issueCheckinReceiptWithSettings(client, token, visitId, reprint) };
  } catch (error) { return { error: error instanceof Error ? error.message : "Receipt could not be prepared." }; }
}
