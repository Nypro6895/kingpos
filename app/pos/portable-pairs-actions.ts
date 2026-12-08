"use server";

import { getCurrentBusinessContext, isSalonManageContext } from "@/lib/current-context";
import { requirePermission } from "@/lib/permissions";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import { withSettingsTarget } from "@/lib/settings-target-context";
import { revalidatePath } from "next/cache";
import type { PortablePairInput, PortablePairResult } from "@/types/portable-pairs";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const UNKNOWN_RESULT = "The result could not be confirmed. Refresh the ID list or retry this same action to check its result.";

/** Bound this ID-management flow only; a timeout never resubmits a mutation. */
function withinOwnerDeadline<T>(operation: PromiseLike<T>, milliseconds: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error(UNKNOWN_RESULT)), milliseconds);
    Promise.resolve(operation).then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** ID administration requires the Owner workspace, never Portable credentials. */
export async function managePortablePairAction(salonId: string, input: PortablePairInput): Promise<PortablePairResult> {
  try {
    return await withSettingsTarget(salonId, async () => {
      const context = await getCurrentBusinessContext();
      if (!context.user || !isSalonManageContext(context) || context.salonId !== salonId) {
        throw Error("Choose this salon in Owner Settings first.");
      }
      await requirePermission("salon_settings.manage", context);
      if (!input || !["list", "create", "signout", "passcode", "delete"].includes(input.action)) {
        throw Error("Choose an ID action in the Owner app.");
      }
      const mutating = input.action !== "list";
      if (["create", "passcode"].includes(input.action) &&
        (typeof input.passcode !== "string" || !/^\d{4}$/.test(input.passcode))) {
        throw Error("Passcode must be exactly 4 digits.");
      }
      const accessId = typeof input.accessId === "string" ? input.accessId.trim() : undefined;
      if (input.action === "create" && !/^[a-zA-Z0-9._-]{3,48}$/.test(accessId ?? "")) {
        throw Error("ID must use 3-48 letters, numbers, dots, dashes or underscores.");
      }
      if (mutating && !UUID.test(input.requestId ?? "")) {
        throw Error("Reopen this action in the updated Owner app and try again.");
      }
      const perKey = ["signout", "passcode", "delete"].includes(input.action);
      if (perKey && !UUID.test(input.keyId ?? "")) throw Error("Choose an ID first.");
      const client = await createAuthenticatedSupabaseServerClient();
      if (!client) throw Error("Reconnect to manage IDs.");
      if (perKey) {
        const owned = await client.from("pos_portable_access_keys").select("id")
          .eq("id", input.keyId!).eq("salon_id", salonId).maybeSingle();
        if (owned.error || !owned.data) throw Error("This ID is not available in the selected salon.");
      }
      // Capture the old stream before revocation; only notify after success.
      const notify = perKey
        ? await withinOwnerDeadline(import("@/lib/portable-workstation-server")
          .then(module => module.prepareOwnerConnectionNotification(input.keyId!)), 8000).catch(() => async () => {})
        : async () => {};
      let result;
      try {
        result = await withinOwnerDeadline(client.rpc("manage_portable_id", {
          p_action: input.action, p_salon: salonId, p_key: input.keyId ?? null,
          p_access_id: accessId ?? null, p_passcode: input.passcode ?? null,
          p_request: mutating ? input.requestId : null,
        }).abortSignal(AbortSignal.timeout(12000)), 12000);
      } catch { return { error: UNKNOWN_RESULT }; }
      const { data, error } = result;
      if (error && result.status === 0) return { error: UNKNOWN_RESULT };
      if (error) throw Error(error.code === "23505" ? "That ID is already in use." : error.message);
      if (data?.error) throw Error(String(data.error));
      if (!Array.isArray(data?.pairs)) throw Error("ID settings could not load.");
      if (mutating) {
        // A lost-response retry must not fence a fresh session created afterwards.
        if (!data.replayed) await withinOwnerDeadline(Promise.resolve().then(notify), 5000).catch(() => {});
        revalidatePath("/settings"); revalidatePath("/pos/settings"); revalidatePath("/pos/portable");
      }
      return { pairs: data.pairs, ...(mutating ? { replayed: data.replayed === true } : {}) };
    }, "manage");
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Reconnect to manage IDs." };
  }
}
