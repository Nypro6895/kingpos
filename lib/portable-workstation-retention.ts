import "server-only";

type RetentionClient = {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string } | null }>;
};
export type PortableTransientCleanup =
  | { status: "completed"; expiredPairLimitsRemoved: number; expiredSelectionsCleared: number; acknowledgedPayloadsScrubbed: number; pendingPayloadsScrubbed?: number; expiredClosedPreviewsCleared?: number }
  | { status: "unavailable" | "failed" };

/** Uses only the existing service RPC and the existing account-maintenance run. */
export async function cleanupPortableWorkstationTransients(client: RetentionClient): Promise<PortableTransientCleanup> {
  try {
    const { data, error } = await client.rpc("portable_workstation_command", {
      p_action: "maintenance", p_actor: { role: "maintenance" }, p_input: {},
    });
    if (error) return { status: error.code === "42883" || error.code === "PGRST202" ? "unavailable" : "failed" };
    if (!data || typeof data !== "object") return { status: "failed" };
    const value = data as Record<string, unknown>;
    // Older backends deliberately have no maintenance action. Do not block
    // their existing erasure jobs or make the new app require an undeployed RPC.
    if (typeof value.error === "string" && (value.status === 400 || value.status === 401)) return { status: "unavailable" };
    const counts = [value.expiredPairLimitsRemoved, value.expiredSelectionsCleared, value.acknowledgedPayloadsScrubbed];
    if (value.maintenanceVersion !== 1 || counts.some(count => typeof count !== "number" || !Number.isSafeInteger(count) || count < 0)) return { status: "failed" };
    const optional: { pendingPayloadsScrubbed?: number; expiredClosedPreviewsCleared?: number } = {};
    for (const key of ["pendingPayloadsScrubbed", "expiredClosedPreviewsCleared"] as const) {
      const count = value[key];
      if (count === undefined) continue; // R1 remains supported.
      if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) return { status: "failed" };
      optional[key] = count;
    }
    return { status: "completed", expiredPairLimitsRemoved: counts[0] as number, expiredSelectionsCleared: counts[1] as number, acknowledgedPayloadsScrubbed: counts[2] as number, ...optional };
  } catch { return { status: "failed" }; }
}
