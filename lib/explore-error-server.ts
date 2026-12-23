import "server-only";
import { unstable_rethrow } from "next/navigation";
import { exploreErrorDigest, exploreRequestId, summarizeExploreError } from "./explore-error-diagnostics";

export type ExploreReadPhase = "identity" | "workspace" | "routing" | "startup";
const reported = new WeakSet<object>();

/** Preserve redirects/not-found and never let diagnostics replace a read result. */
export async function traceExploreRead<T>(phase: ExploreReadPhase, requestId: string, read: () => Promise<T>): Promise<T> {
  try { return await read(); }
  catch (error) {
    unstable_rethrow(error);
    if (error !== null && typeof error === "object" && reported.has(error)) throw error;
    const id = exploreRequestId(requestId);
    const failure = error instanceof Error && Object.isExtensible(error) ? error : new Error("Explore render failed", { cause: error });
    const digest = exploreErrorDigest(error) ?? (id ? `explore:${id}` : null);
    if (digest) Object.assign(failure, { digest });
    reported.add(failure);
    try {
      console.error(JSON.stringify({ event: "explore_error", source: "server-read", route: "/explore", phase,
        requestId: id, digest, ...summarizeExploreError(error) }));
    } catch { /* Observability must not alter recovery. */ }
    throw failure;
  }
}
