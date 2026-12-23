import { exploreErrorDigest, summarizeExploreError } from "./explore-error-diagnostics";

/** One best-effort report per boundary occurrence; never replay an app action. */
export function reportExploreBrowserError(error: unknown, reportId: string) {
  try {
    const body = JSON.stringify({ reportId, digest: exploreErrorDigest(error), ...summarizeExploreError(error) });
    void fetch("/api/explore/errors", { method: "POST", headers: { "Content-Type": "application/json" },
      body, keepalive: true, credentials: "same-origin" }).catch(() => {});
  } catch { /* Offline reports and unsupported keepalive must not break the retry button. */ }
}
