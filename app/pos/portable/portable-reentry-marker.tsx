"use client";

import { useEffect } from "react";
import { PORTABLE_REENTRY_PARAMETER } from "@/lib/portable-session-reentry";
import { isPortableBrowserClient, PORTABLE_HANDOFF_PARAMETER } from "@/lib/portable-browser-entry";

/** Remove only the transient cache-bypass marker after the fresh document mounts. */
export function PortableReentryMarker({ deferToBrowserPinGate = false }: { deferToBrowserPinGate?: boolean }) {
  useEffect(() => {
    if (deferToBrowserPinGate && isPortableBrowserClient()) return;
    const url = new URL(location.href);
    if (!url.searchParams.has(PORTABLE_REENTRY_PARAMETER) && !url.searchParams.has(PORTABLE_HANDOFF_PARAMETER)) return;
    url.searchParams.delete(PORTABLE_REENTRY_PARAMETER);
    url.searchParams.delete(PORTABLE_HANDOFF_PARAMETER);
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  }, [deferToBrowserPinGate]);
  return null;
}
