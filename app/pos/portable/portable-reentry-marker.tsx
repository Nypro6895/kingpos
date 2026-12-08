"use client";

import { useEffect } from "react";
import { PORTABLE_REENTRY_PARAMETER } from "@/lib/portable-session-reentry";

/** Remove only the transient cache-bypass marker after the fresh document mounts. */
export function PortableReentryMarker() {
  useEffect(() => {
    const url = new URL(location.href);
    if (!url.searchParams.has(PORTABLE_REENTRY_PARAMETER)) return;
    url.searchParams.delete(PORTABLE_REENTRY_PARAMETER);
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  }, []);
  return null;
}
