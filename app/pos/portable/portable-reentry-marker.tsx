"use client";

import { useEffect } from "react";
import { clearPortableEntryQuery, isPortableBrowserClient } from "@/lib/portable-browser-entry";

/** Remove only the transient cache-bypass marker after the fresh document mounts. */
export function PortableReentryMarker({ deferToBrowserPinGate = false }: { deferToBrowserPinGate?: boolean }) {
  useEffect(() => {
    if (deferToBrowserPinGate && isPortableBrowserClient()) return;
    clearPortableEntryQuery();
  }, [deferToBrowserPinGate]);
  return null;
}
