import "server-only";
import { createUserScopedSupabaseServerClient, getAccessTokenFromRequest, validateSupabaseAppSession } from "@/lib/supabase/server";
import { assertAuthAvailable, AuthAvailabilityError } from "@/lib/supabase/auth-rest";
import { AuthRejectionError } from "@/lib/supabase/auth-rejection";

export const ACCOUNT_DELETION_RECOVERY_PATH = "/account-deletion/recovery";
export const ACCOUNT_DELETION_RECEIPT_COOKIE = "reylumi-deletion-receipt";
export const isDeletionReceiptToken = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
export type PendingAccountDeletionRecovery = { status: "pending_deletion"; scheduledFor: string; receiptToken: string };
const denied = (code?: string, status?: number) => ["42501", "PT401", "PT403"].includes(code ?? "") || status === 401 || status === 403;

/** Own lifecycle only. This client never becomes a generally admitted app client.
 * Provider identity and the RPC's live session/MFA/grace gate must both succeed. */
export async function readPendingAccountDeletionRecovery(accessToken?: string | null) {
  const token = accessToken === undefined ? await getAccessTokenFromRequest() : accessToken;
  if (!token) return null;
  const client = createUserScopedSupabaseServerClient(token);
  if (!client) throw new AuthAvailabilityError("Account deletion recovery");
  const identity = await client.auth.getUser(token);
  if (identity.error || !identity.data.user) {
    if (identity.error && denied(identity.error.code, identity.error.status)) return null;
    assertAuthAvailable(identity.error, identity.error?.status, "Authentication");
    throw new AuthAvailabilityError("Authentication");
  }
  const result = await client.rpc("get_pending_account_deletion_recovery");
  if (result.error) {
    if (denied(result.error.code)) return null;
    throw new AuthAvailabilityError("Account deletion recovery");
  }
  const data = result.data as Partial<PendingAccountDeletionRecovery> | null;
  if (!data || data.status !== "pending_deletion" || typeof data.scheduledFor !== "string"
    || !Number.isFinite(Date.parse(data.scheduledFor)) || typeof data.receiptToken !== "string"
    || !isDeletionReceiptToken(data.receiptToken)) {
    throw new AuthAvailabilityError("Account deletion recovery");
  }
  return { client, recovery: { status: data.status, scheduledFor: data.scheduledFor, receiptToken: data.receiptToken } as PendingAccountDeletionRecovery };
}

export async function cancelPendingAccountDeletionRecovery() {
  const context = await readPendingAccountDeletionRecovery();
  if (!context) return false;
  // Revalidates the same own session, future grace and unstarted erasure under
  // the original cancellation lock. The earlier read is never authority to write.
  const result = await context.client.rpc("cancel_account_deletion");
  if (result.error) {
    if (denied(result.error.code)) return false;
    throw new AuthAvailabilityError("Account deletion cancellation");
  }
  return result.data?.ok === true && result.data?.status === "active";
}

/** The short-lived receipt is an explicitly saved anonymous read capability,
 * never the current actor's identity. Hide it after another active sign-in.
 * A valid pending actor is handled by its own recovery RPC before this check. */
export async function mayShowSignedOutDeletionReceipt() {
  const token = await getAccessTokenFromRequest();
  if (!token) return true;
  try { return !await validateSupabaseAppSession(token); }
  catch (error) {
    if (error instanceof AuthRejectionError) return true;
    throw error;
  }
}
