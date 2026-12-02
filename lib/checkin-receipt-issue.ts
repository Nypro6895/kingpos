import "server-only";
import { normalizeCheckinReceiptPrintSettings } from "@/lib/checkin-receipt-settings";
import type { CheckinReceipt } from "@/types/checkin-receipt";

type ReceiptRpcClient = { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }> };

/** Anonymous display execution uses only its paired bearer. No owner auth or
 * service secret is imported into this boundary. Reprinting only reads an
 * existing receipt, so starting service cannot allocate or block its reprint.
 */
export async function issueCheckinReceiptWithSettings(client: ReceiptRpcClient, token: string, visitId: string, reprint = false): Promise<CheckinReceipt | null> {
  const args = { p_token: token, p_visit: visitId };
  let reply = await client.rpc(reprint ? "read_configured_checkin_receipt" : "issue_configured_checkin_receipt", args);
  // Legacy initial issuance remains available before the additive migration.
  // A reprint cannot bypass the current preferences or call issuance again.
  const missingWrapper = reply.error?.code === "PGRST202" ||
    (reply.error?.code === "42883" && /(?:function\s+)?(?:public\.)?issue_configured_checkin_receipt\s*\(/i.test(reply.error.message ?? ""));
  if (!reprint && missingWrapper) reply = await client.rpc("issue_checkin_receipt", args);
  if (reply.error) throw new Error("Receipt could not be prepared. Ask the front desk to retry.");
  if (!reply.data) return null;
  const receipt = reply.data as CheckinReceipt;
  return { ...receipt, printSettings: normalizeCheckinReceiptPrintSettings(receipt.printSettings) };
}
