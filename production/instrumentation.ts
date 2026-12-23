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

