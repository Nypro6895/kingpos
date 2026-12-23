import type { Instrumentation } from "next";
import { EXPLORE_REQUEST_ID_HEADER, exploreErrorDigest, exploreDigestRequestId, exploreRequestId, summarizeExploreError } from "@/lib/explore-error-diagnostics";

export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  const path = request.path.split("?")[0];
  if (path !== "/explore" && !path.startsWith("/explore/")) return;
  try {
    const digest = exploreErrorDigest(error);
    const requestId = exploreRequestId(request.headers[EXPLORE_REQUEST_ID_HEADER]) ?? exploreDigestRequestId(digest);
    console.error(JSON.stringify({ event: "explore_error", source: "server-render", route: "/explore",
      requestId, digest, routeType: context.routeType, ...summarizeExploreError(error) }));
  } catch { /* Error reporting must not replace the original failure. */ }
};

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
  if (process.env.NODE_ENV !== "production" || process.env.KINGPOS_DISABLE_BACKGROUND_DISPATCH === "1") return;
  if (process.env.REYLUMI_DISABLE_BACKGROUND_DISPATCH === "1") return;
  const { dispatchBookingMessages } = await import("@/lib/booking-notifications");
  // Portable runs a persistent Node server. Serverless deployments can call the
  // authenticated worker endpoint on their scheduler instead.
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await dispatchBookingMessages(); }
    catch { console.error("Background worker failed; queued work remains available for retry."); }
    finally { running = false; }
  }, 60000);
  timer.unref();
  }
}
